<script lang="ts">
import type { F0PinSegment, ScoreNotationId, SongTonic } from '@vocalcut/core';
import type { LyricsLanguage } from '@vocalcut/g2p';
import type { PianoKeyLabelMode } from './AlignedPianoRoll.vue';
import type { LyricRow } from './arranger-edit';
import type { ReconstructedVoiceRef } from './arranger-compile';
import {
  abortIdleSharedRenderJobs,
  acquireSharedRenderJob,
  awaitSharedRenderJob,
  type SharedRenderJob,
} from './voice-render-job';
import type { InstrumentRegion } from './arranger-audio';
import type { VocalSourceKind } from './nle-timeline';
import type { Instrument } from './instrument-voices';
import type { EventNote, BeatChange, MeterChange, MidiControl } from './midi-score';
import { deepCloneVoiceDraftFields } from './arranger-notation-sync';
import type { CheckedCodaPolicy } from './arranger-checked-coda';
import type { ConsonantLeadPolicy } from './arranger-consonant-lead';

type TrackKind = 'vocal' | 'instrument';

interface StoredVoiceDraft {
  id: string;
  name: string;
  trackKind?: TrackKind;
  events: EventNote[];
  beatMap?: BeatChange[];
  meters?: MeterChange[];
  scoreSource?: string;
  exampleId?: string;
  sourceTextGrid?: WorkspaceAudio['textGrid'];
  referenceAssetId?: string;
  midiSource?: { channel: number; program: number };
  midiTrackName?: string;
  midiProgram?: number;
  midiControls?: MidiControl[];
  midiLyrics?: { sample: number; text: string }[];
  muted?: boolean;
  solo?: boolean;
  hidden?: boolean;
  gain?: number;
  locked?: boolean;
  lyrics: string;
  appliedLyrics: string;
  rows: LyricRow[];
  finalRest: number;
  scoreEditor: string;
  appliedScoreEditor?: string;
  beatsPerMeasure?: 2 | 3 | 4 | 6;
  sourceKind?: VocalSourceKind;
  reconstructedRef?: ReconstructedVoiceRef;
  useReconstructedPose?: boolean;
  referenceF0Points?: { t_smp: number; f0_hz: number }[];
  dampingRate?: number;
  pitchPins?: F0PinSegment[];
  instrumentRegions?: InstrumentRegion[];
  interludeInstrument?: Instrument;
  flutter?: number;
  shimmer?: number;
  vibratoCents?: number;
  consonantLead?: boolean;
  consonantLeadPolicy?: ConsonantLeadPolicy;
  checkedCodaPolicy?: CheckedCodaPolicy;
  primaryLang?: LyricsLanguage;
  secondaryLang?: LyricsLanguage | '';
  dictionaryId?: string;
  renderBreath?: boolean;
  speakerReferenceId?: string;
  appliedDictionaryKey?: string;
}

interface StoredArrangerDraft {
  parts: StoredVoiceDraft[];
  active: string;
  tonic: SongTonic;
  bpm: number;
  notation: ScoreNotationId;
  standard: string;
  zoom: number;
  rowHeight: number;
  keyLabelMode: PianoKeyLabelMode;
  showF0Overlay: boolean;
  gridDivision?: number;
  referencePartId?: string;
  instrument?: Instrument;
}

const arrangerDrafts = new Map<string, StoredArrangerDraft>();
const ARRANGER_DRAFT_STORAGE_KEY = 'vocalcut.arrangerDrafts.v1';
const ARRANGER_MASTER_GAIN_KEY = 'vocalcut.arrangerMasterGain.v1';

function clampGain(value: number | undefined, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(2, value));
}

function isValidPersistedDraft(raw: unknown): raw is StoredArrangerDraft {
  const state = raw as Partial<StoredArrangerDraft> | null;
  return Boolean(
    state
    && typeof state.active === 'string'
    && typeof state.tonic === 'string'
    && Array.isArray(state.parts)
    && Number.isFinite(state.bpm)
    && (state.bpm as number) >= BPM_LIMIT.min
    && (state.bpm as number) <= BPM_LIMIT.max
    && state.parts.every((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.lyrics === 'string' && typeof p.scoreEditor === 'string'
      && Array.isArray(p.rows) && p.rows.every((r) => r && Array.isArray(r.choices))
      && (!p.events || (Array.isArray(p.events) && p.events.every((n) =>
        Number.isInteger(n.midi) && n.midi >= 0 && n.midi <= 127 && Number.isSafeInteger(n.startSmp) && Number.isSafeInteger(n.endSmp) && n.endSmp > n.startSmp)))),
  );
}

function loadPersistedArrangerDraft(key: string): StoredArrangerDraft | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined;
  try {
    const raw = window.localStorage.getItem(ARRANGER_DRAFT_STORAGE_KEY);
    if (!raw) return undefined;
    const map = JSON.parse(raw) as Record<string, { version?: number; state?: unknown }>;
    const entry = map?.[key];
    if (entry?.version !== 2 || !isValidPersistedDraft(entry.state)) return undefined;
    return entry.state;
  } catch {
    return undefined;
  }
}

function savePersistedArrangerDraft(key: string, serialized: Record<string, unknown>): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const raw = window.localStorage.getItem(ARRANGER_DRAFT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, { version: number; updatedAt: number; state: Record<string, unknown> }>) : {};
    const storeMap = parsed && typeof parsed === 'object' ? parsed : {};
    storeMap[key] = { version: 2, updatedAt: Date.now(), state: serialized };
    // Keep at most 4 recent drafts and evict oldest entries on QuotaExceededError
    const entries = Object.entries(storeMap)
      .sort((a, b) => (a[0] === key ? -1 : b[0] === key ? 1 : (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0)))
      .slice(0, 4);
    for (let keep = entries.length; keep >= 1; keep--) {
      try {
        window.localStorage.setItem(ARRANGER_DRAFT_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries.slice(0, keep))));
        return true;
      } catch {
        // retry with fewer older drafts
      }
    }
    return false;
  } catch {
    return false;
  }
}

function loadPersistedMasterGain(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 1;
  try {
    const stored = window.localStorage.getItem(ARRANGER_MASTER_GAIN_KEY);
    if (stored === null || stored.trim() === '') return 1;
    const raw = Number(stored);
    return Number.isFinite(raw) ? clampGain(raw, 1) : 1;
  } catch {
    return 1;
  }
}

function savePersistedMasterGain(gain: number): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ARRANGER_MASTER_GAIN_KEY, String(clampGain(gain, 1)));
  } catch {
    // ignore storage quota errors
  }
}

function defaultVowelIpaForLanguage(lang?: LyricsLanguage | ''): string {
  switch (lang) {
    case 'ja': return 'ä';
    case 'yue': return 'aː';
    case 'en': return 'ɑ';
    case 'zh':
    case 'ko':
    case 'es':
    case 'ltc':
    default: return 'a';
  }
}

function scaleAudioBufferCopy(source: AudioBuffer, gain: number, softLimit = false): AudioBuffer {
  const safeGain = Number.isFinite(gain) ? Math.max(0, Math.min(6, gain)) : 1;
  if (Math.abs(safeGain - 1) <= 1e-6) return source;
  const copy = new AudioBuffer({
    length: source.length,
    numberOfChannels: source.numberOfChannels,
    sampleRate: source.sampleRate,
  });
  if (safeGain === 0) return copy;
  const applyLimit = softLimit && safeGain > 1;
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = copy.getChannelData(ch);
    for (let i = 0; i < src.length; i++) {
      const s = src[i] * safeGain;
      dst[i] = applyLimit ? softLimitVoiceSample(s) : s;
    }
  }
  return copy;
}

function cloneVoiceDraft(part: StoredVoiceDraft): StoredVoiceDraft {
  return deepCloneVoiceDraftFields(part);
}

function restoreArrangerDraft(key: string, draft: StoredArrangerDraft) {
  const current = arrangerDrafts.get(key);
  arrangerDrafts.set(key, current ? {
    ...draft,
    zoom: current.zoom,
    rowHeight: current.rowHeight,
    keyLabelMode: current.keyLabelMode,
    showF0Overlay: current.showF0Overlay,
    instrument: current.instrument,
  } : draft);
  window.dispatchEvent(new CustomEvent('vocalcut:arranger-history', { detail: key }));
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue';
import {
  gmProgramNames,
  gridBeat,
  gridSample,
  instrumentPrograms,
  conflictsWithNote,
  findOverlappingNoteIds,
  resolveOnsetWinsOverlaps,
  fitMelody,
  exportMidiScore,
  readMidiParts,
  type NoteSpan,
  type ScoreMidiTrack,
} from './midi-score';
import {
  inspectSingingProject,
  readSingingProject,
  type SingingProjectSummary,
} from './singing-project';
import { exportSvpProject, exportVsqxProject, type SingingExportTrack } from './singing-project-export';
import {
  applyBatchLyricsToEvents,
  buildLyricsTextFromRows,
  parseBatchLyricsSlots,
  type BatchLyricSlot,
} from './batch-lyrics';
import {
  StereoMixAccumulator,
  encodeArrangement,
  encodeArrangementMix,
  encodeArrangementStemsZip,
  isMemoryAllocationError,
  prepareTrackStem,
  preparedStemToAudioBuffer,
  type AudioFormat,
  type AudioStem,
  type MixInput,
  type PreparedArrangementStem,
} from './arranger-export';
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import { publishPanelSnapshot } from '@/data/panel-snapshots';
import {
  BPM_LIMIT,
  DEFAULT_BASE_PRESSURE_PA,
  DEFAULT_SCORE_NOTATION,
  DYNAMIC_STEP_PA,
  SAMPLE_RATE_HZ,
  SCORE_NOTATIONS,
  TONIC_MIDI,
  evalF0,
  getScoreNotationMeta,
  isScoreNotationId,
  isValidF0Hz,
  msToSamples,
  samplesToMs,
  wrapRawScoreAsSyllables,
  type Clip,
  type F0PinPoint,
  type Syllable,
} from '@vocalcut/core';
import { HISTORICAL_CHINESE_SCHEMES, LYRICS_LANGUAGE_OPTIONS } from '@vocalcut/g2p';
import {
  BUILTIN_KOREAN_ID,
  DEFAULT_HISTORICAL_CHINESE_ID,
  findManagedDictionary,
  isBookCompatibleWithLanguage,
  isDictionarySuperseded,
  listAllPinnedDictionaries,
  mandarinStandardFromDictionaryId,
  routedLanguageDictionaryId,
  splitTextByDictionaryDirectives,
} from '@/data/dictionary-registry';
import { DEFAULT_TRACT_EXTRAS, useWorkbenchStore, type PlayAudioOptions } from '@/stores/workbench';
import {
  pendingPianoPitch,
  arrangerSource,
  arrangerReturn,
  arrangerStageTarget,
  arrangerStageOrigin,
  audioBufferFile,
  audioBufferFileAsync,
  openPronunciationDictionaryManager,
  sendWorkspaceAudio,
  takeWorkspaceAudio,
  type AudioDestination,
  type WorkspaceAudio,
} from '@/data/workspace-transfer';
import SendAudioMenu, { type SendAudioMenuItem } from '@/components/common/SendAudioMenu.vue';
import ArrangerSendProgressModal, {
  type ArrangerSendProgressState,
  type ArrangerSendTrackProgress,
} from './ArrangerSendProgressModal.vue';
import { clipFromTextGrid } from '@/data/textgrid-alignment';
import {
  activeUserEntryCount,
  activeUserLexiconBook,
  dictionaryPrefs,
  isPersonalOverrideBook,
  isStandaloneHistoricalBook,
  lookupUserLexiconReading,
  personalOverrideBooks,
  saveSyllableToUserLexicon,
  setUserLexiconBookReadingFilter,
  updateDictionaryPrefs,
  userLexiconBookEntryCount,
  userLexiconReadingTarget,
  userLexiconBooks,
  userLexiconRevision,
  type ReadingLayerFilter,
  type UserLexiconBook,
} from '@/data/user-lexicon';
import { refreshPinnedMcpDictBook } from '@/data/mcpdict-client';
import {
  DEFAULT_READING_LAYER_FILTER,
  readingLayerFilterSignature,
} from '@/data/reading-layer-filter';
import {
  inspectBooksReadingFilterContext,
  lookupReadingCandidateBadgeFromBooks,
} from '@/data/reading-layer-ui';
import { nasalPoseIpa, parseIpaSuprasegmentals } from '@/data/ipa-segments';
import { ipaPoseSetRevision, loadModelDefaultIpaPoses, prepareModelDefaultIpaSynthesis } from '@/data/ipa-pose-sets';
import { textPoseSource } from '@/data/ipa-pose-source';
import { resolveSyllablePoseSource } from '@/components/research/annotation-audio';
import type { AnnotationTractFrame } from '@/components/research/annotation-edit';
import { synthesisGainMode, voiceRenderLabels, voiceRenderMode } from '@/data/voice-renderer';
import { localModelsRevision } from '@/data/local-models';
import {
  resolveSpeakerReferenceAudio,
  speakerReferenceId,
  speakerReferenceLabelById,
  speakerReferenceRevision,
} from '@/data/synthesis-speaker';
import { measureVoicePlaybackGain, softLimitVoiceSample, voicePlaybackGain } from '@/data/voice-playback-gain';
import { getFullPoseForIpa, splitIpaToPhonemes } from '@/components/research/research-utils';
import CustomSelect from '@/components/common/CustomSelect.vue';
import SplitPane from '@/components/common/SplitPane.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import VoiceRenderSelect from '@/components/common/VoiceRenderSelect.vue';
import SpeakerReferenceSelect from '@/components/common/SpeakerReferenceSelect.vue';
import ReadingLayerFilterBar from '@/components/common/ReadingLayerFilterBar.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import AlignedPianoRoll, { type RollNote, type RollPhone, type SynthF0Point } from './AlignedPianoRoll.vue';
import ArrangerFollowText from './ArrangerFollowText.vue';
import {
  analyzeLyrics,
  applyMandarinReadingOverrides,
  ARRANGER_CREAKY_MAX_HZ,
  ARRANGER_FALSETTO_MIN_HZ,
  ARRANGER_LARYNX_HEIGHT_RANGE,
  arrangementFromPitch,
  distributeScore,
  hasCustomArrangerPhonation,
  isArrangerPhonationAllowed,
  jianpuKeyLabel,
  lyricRowSpans,
  midiHz,
  noteInRange,
  noteTranspositionLimits,
  numberedNote,
  quantizeImportedBeats,
  readingStandard,
  rebindLyrics,
  scoreFromRows,
  scoreRowSpans,
  sourceArrangement,
  type ArrangerPhonationMode,
  type ArrangerTimeRange,
} from './arranger-edit';
import {
  DEFAULT_DIALECT_DICTIONARY_ID,
  arrangerDictionaryFullName,
  arrangerDictionaryShortLabel,
  buildArrangerDialectOptions,
  buildArrangerDictionaryOptions,
  dictionaryIdForTrackLanguage,
  isDialectArrangerDictionary,
  isMandarinArrangerDictionary,
  resolveArrangerDictionary,
  resolveRowLexiconContext,
} from './arranger-dictionaries';
import {
  convertRowsToEvents,
  dynamicToVelocity,
  formatEventsAsNotation,
  parseScoreToEvents,
  planTonicTransposition,
  replaceSyllableEventsFromCell,
  scaleInstrumentRegionsByFactor,
  scalePitchPinsByFactor,
} from './arranger-notation-sync';
import {
  ARRANGER_EXAMPLES,
  DEFAULT_ARRANGER_EXAMPLE,
  extractArrangementStateFromVcproj,
  getArrangerExample,
  type ArrangerAccompanimentRegion,
} from './arranger-examples';
import { compileArrangement, minPhoneSmp, phoneBoundaryLimits, warpReconstructedReference } from './arranger-compile';
import { resolvePlaybackWindow } from '@/data/playback-transport';
import {
  buildEditedPhoneBoundaries,
  DEFAULT_EQUALIZE_PHONE_EXCLUDE,
  equalizeSyllableSegments,
  type EqualizePhoneExcludeOptions,
} from './arranger-phone-timing';
import {
  checkedCodaPolicyForPreset,
  cloneCheckedCodaPolicy,
  detectCheckedCodaPreset,
  isCheckedCodaPolicyActive,
  resolveTrackCheckedCodas,
  type CheckedCodaAction,
  type CheckedCodaBeforeConsonantMode,
  type CheckedCodaPresetId,
} from './arranger-checked-coda';
import {
  cloneConsonantLeadPolicy,
  consonantLeadPolicyForPreset,
  detectConsonantLeadPreset,
  isConsonantLeadPolicyEnabled,
  resolveConsonantLeadPolicy,
  summarizeTrackConsonantLead,
  type ConsonantLeadPresetId,
} from './arranger-consonant-lead';
import { planRestoreExperimentIpa } from './arranger-phoneme-batch';
import {
  applyMissingIpaFix,
  collectMissingIpaSummary,
  formatMissingCharsPreview,
  lookupHomophoneReadingsInDictionary,
  type HomophoneLookupResult,
} from './arranger-missing-ipa';
import {
  arrangementInstrumentCues,
  arrangementInstrumentPieces,
  arrangementInstrumentRegions,
  countUncachedArrangementWindows,
  cropVoicePreview,
  fadeVoicePreview,
  synthesizeArrangement,
  type ArrangementSynthProgress,
} from './arranger-audio';
import {
  PORTAMENTO_RATE,
  arrangementPitchOptions,
  arrangementPitchTargets,
  arrangerDampingRate,
  drawArrangerPitch,
  eraseArrangerPitch,
  isArrangerPin,
  restrictArrangerPitchPins,
  moveArrangerPitchPins,
  transposeArrangerPitchPins,
  withArrangerPitchPins,
  type PitchTool,
} from './arranger-pitch';
import { playInstrumentTimeline, renderInstrumentTimeline, strikeInstrument, type PlaybackStem } from './piano';
import { instruments, supportsTremolo, type InstrumentCue } from './instrument-voices';
import {
  inferPhraseSourceKind,
  isStageVocalTrack,
  readTimeline,
  stageAudioSettings,
  type NleClip,
  type StageAudioTrack,
} from './nle-timeline';
import { companionOf, cropStageFrames, cropStagePhrase } from './stage-voice-clips';
import { importMedia, sessionMedia, studioAudioContext } from './studio-media';
import { useI18n } from '@/i18n';

type VoiceDraft = StoredVoiceDraft;
type VoiceAction = 'audition' | 'syllable' | 'send';
type MeterKey = '2/4' | '3/4' | '4/4' | '6/8';

interface RenderedVoice {
  signature: string;
  clip: Clip;
  audio: AudioBuffer;
  frames: NonNullable<NleClip['poseFrames']>;
  m27RowsPa?: number[][];
  actualF0Points?: SynthF0Point[];
  sourceKind: VocalSourceKind;
}

type VoiceRenderJob = SharedRenderJob<RenderedVoice, ArrangementSynthProgress>;

const ARRANGER_VOICE_WINDOW_OPTIONS = { firstWindowSeconds: 4, maxWindowSeconds: 16 } as const;
const ARRANGER_WEB_STREAM_WINDOW_OPTIONS = { firstWindowSeconds: 6, maxWindowSeconds: 10 } as const;
const ARRANGER_WEB_PREBUFFER_WINDOW_OPTIONS = { maxWindowSeconds: 12 } as const;
function arrangerStreamWindowOptions() {
  return __APP_STATIC_WEB__ && voiceRenderMode.value === 'neural'
    ? ARRANGER_WEB_STREAM_WINDOW_OPTIONS
    : ARRANGER_VOICE_WINDOW_OPTIONS;
}

const store = useWorkbenchStore();
const { t, locale: currentLocale } = useI18n();
const instrumentOptions = computed(() => {
  void currentLocale.value;
  return instruments.map((opt) => ({ value: opt.value, label: opt.label }));
});
const FRAME_SMP = SAMPLE_RATE_HZ / 50; // 960 samples @ 48 kHz
const LEAD_MS = 75;
const leadingSmp = msToSamples(LEAD_MS + 30);
const MAX_ARRANGER_SMP = leadingSmp + 900 * SAMPLE_RATE_HZ;

function extractF0PointsFromRows(rowsPa: readonly number[][]): { t_smp: number; f0_hz: number }[] {
  const points: { t_smp: number; f0_hz: number }[] = [];
  for (let i = 0; i < rowsPa.length; i++) {
    const row = rowsPa[i];
    if (!row || row.length < 19) continue;
    const f0 = row[17];
    const pr = row[18];
    const ra = row[23] ?? 1;
    if (isValidF0Hz(f0) && pr > 35 && Math.abs(ra) > 0.004) {
      points.push({ t_smp: Math.round((i + 0.5) * FRAME_SMP), f0_hz: f0 });
    }
  }
  return points;
}

function buildReconstructedRef(
  label: string,
  clip: Clip | undefined,
  rowsPa: number[][],
  frames?: { u: number; params: number[] }[],
  fallbackDurationSmp?: number,
): ReconstructedVoiceRef {
  const origin = clip?.start_smp ?? 0;
  const durationSmp = Math.max(
    FRAME_SMP,
    clip && clip.end_smp > clip.start_smp ? clip.end_smp - clip.start_smp : fallbackDurationSmp ?? rowsPa.length * FRAME_SMP,
  );
  const syllableSpans = (clip?.syllable_order ?? [])
    .map((id) => clip?.syllables[id])
    .filter((s): s is Syllable => Boolean(s && s.end_smp > s.start_smp))
    .map((syl) => ({
      text: syl.text,
      ipa: syl.ipa.join(''),
      startSmp: Math.max(0, syl.start_smp - origin),
      endSmp: Math.min(durationSmp, syl.end_smp - origin),
      phones: syl.segments.map((phone) => ({
        ipa: phone.ipa,
        startSmp: Math.max(0, phone.start_smp - origin),
        endSmp: Math.min(durationSmp, phone.end_smp - origin),
      })),
    }));
  return {
    label,
    durationSmp,
    m27RowsPa: rowsPa.map((r) => [...r]),
    frames: frames?.map((f) => ({ u: f.u, params: [...f.params] })),
    syllableSpans,
  };
}

function clipSignatureStamp(clip: Clip | undefined): string {
  if (!clip) return 'empty';
  return JSON.stringify([
    clip.id,
    clip.start_smp,
    clip.end_smp,
    clip.source,
    clip.annotation_controls?.f0_pins?.filter(isArrangerPin),
    clip.syllable_order.map((id) => {
      const s = clip.syllables[id];
      return s ? [id, s.text, s.ipa, s.start_smp, s.end_smp, s.targets] : null;
    }),
  ]);
}

function inferTrackKind(part: Partial<StoredVoiceDraft>): TrackKind {
  if (part.trackKind === 'vocal' || part.trackKind === 'instrument') return part.trackKind;
  if (part.reconstructedRef || part.lyrics?.trim() || part.rows?.some((r) => !r.instrumental)) return 'vocal';
  if (part.events?.some((e) => Boolean(e.lyricId))) return 'vocal';
  return part.midiSource || (part.events?.length ?? 0) > 0 ? 'instrument' : 'vocal';
}

function normalizeStoredDraft(
  raw: StoredArrangerDraft,
): StoredArrangerDraft {
  const resolvedNotation = isScoreNotationId(raw.notation) ? raw.notation : DEFAULT_SCORE_NOTATION;
  const parts = raw.parts.map((part) => {
    const cloned = cloneVoiceDraft({ ...part, events: Array.isArray(part.events) ? part.events : [] });
    if (!Array.isArray(part.events)) {
      // Upgrade legacy row-only draft seamlessly onto unified EventNote[]
      const converted = convertRowsToEvents(cloned.rows, raw.tonic, raw.bpm, resolvedNotation, leadingSmp);
      cloned.events = converted.events;
      if (converted.beatMap) cloned.beatMap = converted.beatMap;
      cloned.rows = cloned.rows.filter((r) => !r.instrumental);
    }
    cloned.trackKind = inferTrackKind(cloned);
    if (cloned.gain === undefined || !Number.isFinite(cloned.gain)) cloned.gain = 1;
    return cloned;
  });
  return {
    ...raw,
    notation: resolvedNotation,
    parts,
  };
}

// Resolve initial target clip strictly isolated from annotation's temporary `clip_phrase_1` unless explicitly transferred.
const initialProjectId = store.project.value.id;
const wsTransfer = takeWorkspaceAudio('arranger');
const explicitSourceId = arrangerSource.value && store.project.value.clips[arrangerSource.value]
  ? arrangerSource.value
  : null;
arrangerSource.value = null;

const requestPitch = pendingPianoPitch.value;
const pitchClipId = !wsTransfer && !explicitSourceId && requestPitch?.projectId === initialProjectId
  && store.project.value.clips[requestPitch.clipId]
  ? requestPitch.clipId
  : null;

function findProjectArrangementClipId(): string | undefined {
  const arrangements = store.project.value.arrangements;
  if (!arrangements) return undefined;
  const preferred = store.activeArrangerClipId.value;
  if (preferred && arrangements[preferred]?.version === 2) return preferred;
  if (arrangements.clip_arranger_1?.version === 2) return 'clip_arranger_1';
  return Object.keys(arrangements).find((id) => arrangements[id]?.version === 2);
}

function ensureClipExistsInProject(targetId: string): string {
  if (store.project.value.clips[targetId]) return targetId;
  const fallbackVoice = store.activeVoiceId.value || store.project.value.voice_order[0] || 'voice_lead';
  store.project.value.clips[targetId] = {
    id: targetId,
    kind: 'phrase',
    voice_id: fallbackVoice,
    start_smp: 0,
    end_smp: 0,
    variants: ['synth'],
    active_variant: 'synth',
    syllable_order: [],
    syllables: {},
  };
  if (!store.project.value.clip_order.includes(targetId)) {
    store.project.value.clip_order.push(targetId);
  }
  return targetId;
}

function ensureIsolatedArrangerClipId(): string {
  const savedArrangementId = findProjectArrangementClipId();
  if (savedArrangementId) return ensureClipExistsInProject(savedArrangementId);
  const preferred = store.activeArrangerClipId.value || 'clip_arranger_1';
  if (store.project.value.clips[preferred]) return preferred;
  if (store.project.value.clips.clip_arranger_1) return 'clip_arranger_1';
  return ensureClipExistsInProject('clip_arranger_1');
}

const returnToPart = arrangerReturn.value;
arrangerReturn.value = null;
const resolvedInitialClipId = returnToPart?.clipId ?? explicitSourceId ?? pitchClipId ?? ensureIsolatedArrangerClipId();
const clipId = ref<string>(resolvedInitialClipId);
store.activeArrangerClipId.value = clipId.value;

const stageOriginSnapshot = arrangerStageOrigin.value;
const sourceTrack = arrangerStageTarget.value;
arrangerStageOrigin.value = null;
arrangerStageTarget.value = null;

const storedClip = store.project.value.clips[clipId.value];
const importedPitch = !wsTransfer && requestPitch?.projectId === initialProjectId && requestPitch.clipId === clipId.value
  && requestPitch.startSmp === storedClip?.start_smp && requestPitch.endSmp === storedClip?.end_smp
  ? requestPitch
  : null;
const freshPitch = Boolean(importedPitch && !importedPitch.opened);
if (importedPitch) importedPitch.opened = true;

const timelineSnapshot = stageOriginSnapshot?.projectId === initialProjectId
  ? readTimeline(store.project.value, store.activeClipId.value)
  : [];
const placement = stageOriginSnapshot?.projectId === initialProjectId
  ? timelineSnapshot.find((item) => item.id === stageOriginSnapshot.clipId && item.phraseId === clipId.value)
  : undefined;

const trimmed = Boolean(!wsTransfer && !importedPitch && placement && storedClip && (
  placement.sourceStartSmp !== storedClip.start_smp
  || placement.endSmp - placement.startSmp < storedClip.end_smp - storedClip.start_smp
));

const initialSourceClip = (() => {
  if (wsTransfer) {
    const estDur = wsTransfer.clip
      ? Math.max(FRAME_SMP, wsTransfer.clip.end_smp - wsTransfer.clip.start_smp)
      : wsTransfer.m27RowsPa?.length
        ? wsTransfer.m27RowsPa.length * FRAME_SMP
        : Math.max(FRAME_SMP, Math.round((wsTransfer.renderedAudio?.duration ?? wsTransfer.textGrid?.xmax ?? 1) * SAMPLE_RATE_HZ));
    if (wsTransfer.clip && wsTransfer.clip.syllable_order.length > 0) {
      return wsTransfer.clip;
    }
    if (wsTransfer.textGrid) {
      const tgClip = clipFromTextGrid(wsTransfer.textGrid, estDur, clipId.value, store.activeVoiceId.value);
      if (tgClip) return tgClip;
    }
    return wsTransfer.clip;
  }
  if (trimmed && storedClip && placement) {
    const cropped = cropStagePhrase(storedClip, placement.sourceStartSmp, placement.endSmp - placement.startSmp);
    if (cropped.source) delete cropped.source.score;
    return cropped;
  }
  return storedClip;
})();

const initialReconBundle = ((): {
  ref?: ReconstructedVoiceRef;
  sourceKind: VocalSourceKind;
  f0Points?: { t_smp: number; f0_hz: number }[];
} => {
  if (wsTransfer) {
    const rows = wsTransfer.m27RowsPa;
    const kind: VocalSourceKind = wsTransfer.sourceKind
      ?? inferPhraseSourceKind(initialSourceClip, Boolean(rows?.length))
      ?? (rows?.length ? 'audio-reconstruct' : 'ipa-synth');
    if (rows?.length && kind === 'audio-reconstruct') {
      const f0Points = extractF0PointsFromRows(rows);
      return {
        ref: buildReconstructedRef(wsTransfer.label || wsTransfer.file.name, initialSourceClip, rows, wsTransfer.frames),
        sourceKind: 'audio-reconstruct',
        f0Points,
      };
    }
    return { sourceKind: kind };
  }
  const assetId = placement?.assetId ?? initialSourceClip?.asset_id;
  const asset = assetId ? store.project.value.assets[assetId] : undefined;
  const media = assetId ? sessionMedia.get(assetId) : undefined;
  const v1Peer = placement ? timelineSnapshot.find((c) => c.track === 'v1' && companionOf(c, placement)) : undefined;
  const rawRows = placement?.m27RowsPa ?? v1Peer?.m27RowsPa ?? media?.transferred?.rowsPa;
  const rawFrames = placement?.poseFrames ?? v1Peer?.poseFrames ?? media?.transferred?.frames;
  const explicitKind = placement?.sourceKind ?? media?.sourceKind ?? media?.transferred?.sourceKind
    ?? (asset?.role === 'studio_reconstruct' ? 'audio-reconstruct' : asset?.role === 'studio_synthesis' ? 'ipa-synth' : undefined)
    ?? inferPhraseSourceKind(initialSourceClip, Boolean(rawRows?.length));

  if (rawRows?.length && explicitKind === 'audio-reconstruct') {
    const startFrame = placement ? Math.floor(placement.sourceStartSmp / FRAME_SMP) : 0;
    const endFrame = placement
      ? Math.ceil((placement.sourceStartSmp + (placement.endSmp - placement.startSmp)) / FRAME_SMP)
      : rawRows.length;
    const slicedRows = rawRows.slice(Math.max(0, startFrame), Math.min(rawRows.length, endFrame));
    const totalLen = v1Peer?.sourceLength ?? placement?.sourceLength ?? asset?.duration_smp ?? rawRows.length * FRAME_SMP;
    const slicedFrames = placement && rawFrames?.length
      ? cropStageFrames(rawFrames, placement.sourceStartSmp, placement.endSmp - placement.startSmp, totalLen)
      : rawFrames;
    if (slicedRows.length > 0) {
      return {
        ref: buildReconstructedRef(
          placement?.label ?? asset?.path ?? t('studio.arranger.reconstructedVoiceTrack'),
          initialSourceClip,
          slicedRows,
          slicedFrames,
          placement ? placement.endSmp - placement.startSmp : undefined,
        ),
        sourceKind: 'audio-reconstruct',
        f0Points: extractF0PointsFromRows(slicedRows),
      };
    }
  }
  return { sourceKind: explicitKind ?? 'ipa-synth' };
})();

const speakerId = computed(() => {
  const c = store.project.value.clips[clipId.value];
  return c?.voice_id && store.project.value.voices[c.voice_id] ? c.voice_id : store.activeVoiceId.value;
});
const voice = computed(() => store.project.value.voices[speakerId.value]);

const initialBpm = initialSourceClip?.source?.score_bpm ?? store.project.value.settings.tempo_map[0]?.bpm ?? 92;
const initialTonic: SongTonic = initialSourceClip?.source?.score_tonic ?? (initialProjectId.startsWith('duet_') ? 'D3' : 'C3');
const initialNotation: ScoreNotationId = isScoreNotationId(initialSourceClip?.source?.score_notation)
  ? initialSourceClip.source.score_notation
  : DEFAULT_SCORE_NOTATION;

const sourcePins = explicitSourceId && clipId.value === store.activeClipId.value
  ? (store.project.value.f0_pins ?? []).flatMap((pin) => pin.points).sort((a, b) => a.t_smp - b.t_smp)
  : [];

function sourcePitchAt(sample: number): number | undefined {
  let lo = 0;
  let hi = sourcePins.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sourcePins[mid].t_smp < sample) lo = mid + 1;
    else hi = mid;
  }
  const left = sourcePins[lo - 1];
  const right = sourcePins[lo];
  const nearest = !left || (right && right.t_smp - sample < sample - left.t_smp) ? right : left;
  return nearest && Math.abs(nearest.t_smp - sample) <= msToSamples(150) ? nearest.f0_hz : undefined;
}

function buildDraftKey(pid: string, cid: string): string {
  return `${pid}::${cid}`;
}

const currentDraftKey = computed(() => buildDraftKey(store.project.value.id, clipId.value));
if (freshPitch || explicitSourceId) {
  arrangerDrafts.delete(currentDraftKey.value);
}

function projectDraft(): StoredArrangerDraft | undefined {
  const record = store.project.value.arrangements?.[clipId.value];
  if (record?.version !== 2) return undefined;
  if (!isValidPersistedDraft(record.state)) return undefined;
  return record.state;
}

const isTransientClipOpen = Boolean(freshPitch || explicitSourceId || (stageOriginSnapshot && trimmed));
const rawSavedDraft = (isTransientClipOpen ? undefined : projectDraft())
  ?? (wsTransfer || isTransientClipOpen ? undefined : arrangerDrafts.get(currentDraftKey.value))
  ?? (wsTransfer || isTransientClipOpen ? undefined : loadPersistedArrangerDraft(currentDraftKey.value))
  ?? null;
const savedDraft = rawSavedDraft ? normalizeStoredDraft(rawSavedDraft) : null;

function buildVoicePartFromSource(
  src: Clip | undefined,
  useTonic: SongTonic,
  useBpm: number,
  useNotation: ScoreNotationId,
  pitchPts?: readonly { t_smp: number; f0_hz: number }[],
  reconRef?: ReconstructedVoiceRef,
  srcKind: VocalSourceKind = 'ipa-synth',
): VoiceDraft {
  const refHz = voice.value?.f0_ref_hz ?? 165;
  let arranged: { rows: LyricRow[]; finalRest: number };
  if (pitchPts?.length && src && src.syllable_order.length > 0 && !src.source?.score) {
    arranged = arrangementFromPitch(src, useTonic, useBpm, refHz, pitchPts, useNotation);
  } else if (src && (src.syllable_order.length > 0 || src.source?.score)) {
    arranged = sourceArrangement(src, useTonic, useBpm, refHz, sourcePitchAt, useNotation);
  } else if (reconRef && (!src || src.syllable_order.length === 0)) {
    const durBeats = quantizeImportedBeats((reconRef.durationSmp / SAMPLE_RATE_HZ) * (useBpm / 60));
    const sortedHz = (pitchPts ?? []).map((p) => p.f0_hz).sort((a, b) => a - b);
    const medHz = sortedHz.length ? sortedHz[Math.floor(sortedHz.length / 2)] : refHz;
    const midi = Math.max(36, Math.min(83, Math.round(69 + 12 * Math.log2(medHz / 440))));
    const row: LyricRow = {
      id: crypto.randomUUID(),
      char: t('studio.arranger.defaultLaChar'),
      ipa: 'la',
      choices: ['la'],
      preferredSmp: reconRef.durationSmp,
      score: numberedNote(midi, useTonic, durBeats, 0, useNotation),
      restBefore: 0,
    };
    arranged = { rows: [row], finalRest: 0 };
  } else {
    arranged = { rows: [], finalRest: 0 };
  }

  const lyrics = src?.source?.lyrics ?? arranged.rows.filter((r) => !r.instrumental).map((r) => r.char).join('');
  let events: EventNote[] = [];
  let beatMap: BeatChange[] | undefined;

  if (wsTransfer?.textGrid && src && arranged.rows.length === src.syllable_order.length) {
    events = arranged.rows.flatMap((row, i) => {
      const syl = src.syllables[src.syllable_order[i]];
      const parsed = parseScoreToEvents(`《${row.score}》`, [row], useTonic, useBpm, useNotation, 0);
      if (!parsed.ok || !parsed.events.length) return [];
      const total = parsed.events.reduce((s, e) => s + (e.endSmp - e.startSmp), 0) || 1;
      let acc = 0;
      const sylStart = leadingSmp + syl.start_smp - src.start_smp;
      const sylDur = Math.max(1, syl.end_smp - syl.start_smp);
      return parsed.events.map((ev) => {
        const startSmp = sylStart + Math.round((sylDur * acc) / total);
        acc += ev.endSmp - ev.startSmp;
        const endSmp = Math.max(startSmp + 1, sylStart + Math.round((sylDur * acc) / total));
        return { id: crypto.randomUUID(), midi: ev.midi, startSmp, endSmp, velocity: ev.velocity, lyricId: row.id };
      });
    });
  } else if (src?.source?.score && src.source.transcription === 'jianpu-arranger') {
    const vocalOnly = arranged.rows.filter((r) => !r.instrumental);
    const parsed = parseScoreToEvents(
      src.source.score,
      vocalOnly,
      useTonic,
      useBpm,
      useNotation,
      leadingSmp,
      { instrumental: vocalOnly.length === 0 },
    );
    if (parsed.ok) {
      events = parsed.events;
      beatMap = parsed.beatMap;
    } else {
      const converted = convertRowsToEvents(arranged.rows, useTonic, useBpm, useNotation, leadingSmp);
      events = converted.events;
      beatMap = converted.beatMap;
    }
  } else if (arranged.rows.length > 0) {
    const converted = convertRowsToEvents(arranged.rows, useTonic, useBpm, useNotation, leadingSmp);
    events = converted.events;
    beatMap = converted.beatMap;
  }

  const vocalRowsOnly = arranged.rows.filter((r) => !r.instrumental);
  const formatted = formatEventsAsNotation(events, vocalRowsOnly, useTonic, useBpm, useNotation, leadingSmp, beatMap);
  const trackKind: TrackKind = vocalRowsOnly.length > 0 || lyrics.trim() || reconRef ? 'vocal' : (events.length > 0 ? 'instrument' : 'vocal');

  return {
    id: 'part-1',
    name: trackKind === 'instrument' ? t('studio.arranger.defaultInstTrack', { n: 1 }) : t('studio.arranger.defaultLeadTrack'),
    trackKind,
    events,
    beatMap,
    meters: [{ beat: 0, numerator: 4, denominator: 4 }],
    lyrics,
    appliedLyrics: lyrics,
    sourceTextGrid: wsTransfer?.textGrid,
    rows: vocalRowsOnly,
    finalRest: arranged.finalRest,
    scoreEditor: formatted.full,
    appliedScoreEditor: formatted.full,
    beatsPerMeasure: 4,
    gain: 1,
    sourceKind: srcKind,
    reconstructedRef: reconRef,
    useReconstructedPose: Boolean(reconRef),
    referenceF0Points: pitchPts ? [...pitchPts] : undefined,
    dampingRate: arrangerDampingRate(src),
    flutter: src?.annotation_controls?.perturbation?.flutter,
    shimmer: src?.annotation_controls?.perturbation?.shimmer,
    vibratoCents: src?.annotation_controls?.vibrato?.depth_cents,
    pitchPins: src?.annotation_controls?.f0_pins?.filter(isArrangerPin) ?? [],
  };
}

const tonic = ref<SongTonic>(savedDraft?.tonic ?? initialTonic);
const bpm = ref<number>(savedDraft?.bpm ?? initialBpm);
const notation = ref<ScoreNotationId>(savedDraft?.notation ?? initialNotation);
const standard = ref<string>(
  readingStandard(savedDraft?.standard ?? initialSourceClip?.source?.reading_standard ?? initialSourceClip?.source?.transcription),
);
const zoom = ref<number>(savedDraft?.zoom ?? 1.25);
const rowHeight = ref<number>(savedDraft?.rowHeight ?? 24);
const keyLabelMode = ref<PianoKeyLabelMode>(savedDraft?.keyLabelMode ?? 'note');
const showF0Overlay = ref<boolean>(savedDraft?.showF0Overlay ?? true);
const instrument = ref<Instrument>(savedDraft?.instrument ?? placement?.arrangementInstrument?.instrument ?? 'piano');
const masterGain = ref<number>(loadPersistedMasterGain());
let setLiveMixMasterGain: ((gain: number) => void) | undefined;
let setLiveInstrumentMasterGain: ((gain: number) => void) | undefined;
let lastDraftPersistFailed = false;
let warnedDraftPersistFailed = false;
let skipAutoDraftPersist = isTransientClipOpen;

function liveVoiceGainFor(part: VoiceDraft | undefined, masterOverride?: number): number {
  const m = clampGain(masterOverride ?? masterGain.value, 1);
  return clampGain(part?.gain ?? 1, 1) * m;
}

function applyLiveGainPreview(trackGainVal?: number, masterGainVal?: number): void {
  const m = clampGain(masterGainVal ?? masterGain.value, 1);
  setLiveMixMasterGain?.(m);
  setLiveInstrumentMasterGain?.(m);
  if (voicePlaybackPartId.value) {
    const playingPart = parts.value.find((p) => p.id === voicePlaybackPartId.value) ?? active.value;
    const tGain = trackGainVal !== undefined && playingPart?.id === active.value.id
      ? clampGain(trackGainVal, 1)
      : clampGain(playingPart?.gain ?? 1, 1);
    store.setActivePlaybackGain(tGain * m);
  }
}

watch(masterGain, (next) => {
  savePersistedMasterGain(next);
  applyLiveGainPreview(undefined, next);
});

const notationOptions = SCORE_NOTATIONS.map((item) => ({
  value: item.id,
  label: item.shortLabel,
  badge: item.summary,
}));
const activeNotationMeta = computed(() => getScoreNotationMeta(notation.value));

const incomingPart: VoiceDraft = {
  ...buildVoicePartFromSource(
    initialSourceClip,
    tonic.value,
    bpm.value,
    notation.value,
    importedPitch?.points ?? initialReconBundle.f0Points,
    initialReconBundle.ref,
    initialReconBundle.sourceKind,
  ),
  instrumentRegions: placement?.sourceStartSmp === 0 && placement.endSmp - placement.startSmp === placement.sourceLength
    ? placement.arrangementInstrument?.regions
    : undefined,
};
if (incomingPart.rows.some((r) => !r.instrumental)) {
  incomingPart.appliedDictionaryKey = buildPartDictionaryKey(incomingPart, standard.value);
}
const previousParts = savedDraft?.parts.map(cloneVoiceDraft) ?? [];
if (wsTransfer && previousParts.length) {
  incomingPart.id = crypto.randomUUID();
  incomingPart.name = wsTransfer.label || wsTransfer.file.name;
}
const gridDivision = ref(savedDraft?.gridDivision ?? 16);
const referencePartId = ref(savedDraft?.referencePartId ?? '');
const parts = ref<VoiceDraft[]>(savedDraft ? (wsTransfer ? [...previousParts, incomingPart] : previousParts) : [incomingPart]);

if (wsTransfer?.file) {
  const sourcePart = parts.value.find((p) => p.id === incomingPart.id)!;
  void importMedia(wsTransfer.file, wsTransfer.renderedAudio).then((asset) => {
    if (!alive || store.project.value.id !== initialProjectId || !parts.value.includes(sourcePart)) return;
    if (!store.project.value.assets[asset.id]) store.project.value.asset_order.push(asset.id);
    store.project.value.assets[asset.id] = asset;
    sourcePart.referenceAssetId = asset.id;
  }).catch(() => store.pushToast(t('studio.arranger.toastDecodeRefFailed'), 'warning'));
}

const activeId = ref<string>(wsTransfer ? incomingPart.id : returnToPart?.partId ?? savedDraft?.active ?? parts.value[0]?.id ?? '');
const emptyView: VoiceDraft = {
  id: '',
  name: '',
  trackKind: 'vocal',
  events: [],
  lyrics: '',
  appliedLyrics: '',
  rows: [],
  finalRest: 0,
  scoreEditor: '',
  gain: 1,
};
const active = computed(() => parts.value.find((part) => part.id === activeId.value) ?? parts.value[0] ?? emptyView);
const isVocalTrack = computed(() => inferTrackKind(active.value) === 'vocal');
const lyricsOpen = ref<boolean>(inferTrackKind(active.value) === 'vocal' || active.value.rows.length > 0);
const allTracks = ref(true);

const trackInstrument = computed<Instrument>(() => active.value.interludeInstrument ?? instrument.value);
const instrumentLabel = computed(() => instrumentOptions.value.find((option) => option.value === trackInstrument.value)?.label ?? t('studio.instrument.piano'));

function selectInstrument(value: string | number) {
  const next = value as Instrument;
  stopInstrumentPreview();
  editArranger(t('studio.arranger.cmdSetInstrument'), () => {
    active.value.interludeInstrument = next;
    active.value.midiProgram = instrumentPrograms[next];
    active.value.instrumentRegions = undefined;
    instrument.value = next;
  });
}

const rangeInstrument = ref<Instrument>(instrument.value);
const rangeInstrumentLabel = computed(() => instrumentOptions.value.find((option) => option.value === rangeInstrument.value)?.label ?? t('studio.instrument.piano'));

// Mutually exclusive roll tool state
const pitchTool = ref<PitchTool>('notes');
const pencil = ref(false);
const lyricPencil = ref(false);
const rangeLyrics = ref(false);
const verticalPencil = ref(true);
const verticalInstrumentPencil = ref(true);
const pencilChangesPitch = computed({
  get: () => (lyricPencil.value ? verticalPencil.value : verticalInstrumentPencil.value),
  set: (value: boolean) => {
    if (lyricPencil.value) verticalPencil.value = value;
    else verticalInstrumentPencil.value = value;
  },
});

const activeRollTool = computed<'notes' | 'pencil' | 'draw' | 'erase' | 'range'>(() => {
  if (pencil.value) return 'pencil';
  return pitchTool.value;
});

function setRollTool(tool: 'notes' | 'pencil' | 'draw' | 'erase' | 'range') {
  if (tool === 'pencil') {
    if (active.value.locked) {
      store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
      return;
    }
    const next = !pencil.value;
    pencil.value = next;
    lyricPencil.value = false;
    rangeLyrics.value = false;
    pitchTool.value = 'notes';
    return;
  }
  pencil.value = false;
  lyricPencil.value = false;
  rangeLyrics.value = false;
  pitchTool.value = tool;
}

const rollToolButtons = computed<ReadonlyArray<{ id: 'notes' | 'pencil' | 'draw' | 'erase' | 'range'; label: string; title: string }>>(() => [
  { id: 'notes', label: t('studio.arranger.tool.notes.label'), title: t('studio.arranger.tool.notes.title') },
  { id: 'pencil', label: t('studio.arranger.tool.pencil.label'), title: t('studio.arranger.tool.pencil.title') },
  { id: 'draw', label: t('studio.arranger.tool.draw.label'), title: t('studio.arranger.tool.draw.title') },
  { id: 'erase', label: t('studio.arranger.tool.erase.label'), title: t('studio.arranger.tool.erase.title') },
  { id: 'range', label: t('studio.arranger.tool.range.label'), title: t('studio.arranger.tool.range.title') },
]);

// Live slider preview draft so CompactSlider updates immediately while dragging and commits 1 undo step on @change
const dragSliders = ref<Record<string, number>>({});
function sliderVal(key: string, committed: number): number {
  return key in dragSliders.value ? dragSliders.value[key] : committed;
}
function previewSlider(key: string, val: number): void {
  dragSliders.value = { ...dragSliders.value, [key]: val };
}
function commitSlider(key: string, val: number, commit: (v: number) => void): void {
  if (key in dragSliders.value) {
    const next = { ...dragSliders.value };
    delete next[key];
    dragSliders.value = next;
  }
  commit(val);
}

const trackColors = [
  'var(--accent)',
  'var(--teal)',
  'var(--warning)',
  'var(--danger)',
  'var(--success)',
  'color-mix(in srgb, var(--accent) 55%, var(--teal))',
  'color-mix(in srgb, var(--warning) 55%, var(--danger))',
  'color-mix(in srgb, var(--teal) 55%, var(--success))',
];
function trackColor(index: number) {
  return trackColors[index % trackColors.length];
}

const dampingRate = computed(() => active.value.dampingRate ?? PORTAMENTO_RATE.initial);

// Bidirectional score text <-> EventNote[]
const scoreDraft = ref<string | null>(null);

const eventNotation = computed(() => formatEventsAsNotation(
  active.value.events,
  active.value.rows,
  tonic.value,
  bpm.value,
  notation.value,
  leadingSmp,
  active.value.beatMap,
));

const scoreInput = computed({
  get: (): string => (scoreDraft.value !== null ? scoreDraft.value : eventNotation.value.full),
  set: (value: string) => {
    scoreDraft.value = value;
  },
});

const isScoreDirty = computed(() => scoreDraft.value !== null && scoreDraft.value.trim() !== eventNotation.value.full.trim());

function eventRowScore(row: LyricRow): string {
  return eventNotation.value.rowScores.get(row.id) ?? '';
}

function updateNotation(val: string | number) {
  if (!isScoreNotationId(val) || val === notation.value) return;
  const hadDraft = isScoreDirty.value;
  notation.value = val;
  scoreDraft.value = null;
  for (const part of parts.value) {
    const formatted = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, val, leadingSmp, part.beatMap);
    part.scoreEditor = formatted.full;
    part.appliedScoreEditor = formatted.full;
  }
  mirrorPrimaryPartToProjectClip();
  if (hadDraft) {
    store.pushToast(t('studio.arranger.toastSwitchedNotation', { label: getScoreNotationMeta(val).shortLabel }), 'info', 2200);
  }
}

const activeRowId = ref<string | null>(active.value.rows[0]?.id ?? null);
const activeNoteIndex = ref(0);
const cursorSmp = ref(0);
const selectedRange = ref<{ startSmp: number; endSmp: number }>();
const activeRow = computed(() => active.value.rows.find((row) => row.id === activeRowId.value));
const arrangerPanel = ref<HTMLElement>();
const rollPanel = ref<HTMLElement>();
const trackList = ref<HTMLElement>();
const renamingId = ref('');
const nameDraft = ref('');

function beginRename(part: VoiceDraft) {
  if (part.locked) {
    store.pushToast(t('studio.arranger.toastUnlockFirst'), 'info');
    return;
  }
  if (renamingId.value && renamingId.value !== part.id) {
    const prev = parts.value.find((item) => item.id === renamingId.value);
    if (prev) finishRename(prev, true);
  }
  renamingId.value = part.id;
  nameDraft.value = part.midiTrackName || part.name;
  void nextTick(() => {
    const field = trackList.value?.querySelector<HTMLInputElement>('input.track-name-input');
    field?.focus();
    field?.select();
  });
}

function finishRename(part: VoiceDraft, save: boolean, returnFocus = false) {
  if (renamingId.value !== part.id) return;
  renamingId.value = '';
  const name = nameDraft.value.trim();
  if (save && parts.value.includes(part) && !part.locked && name && name !== (part.midiTrackName || part.name)) {
    editArranger(t('studio.arranger.cmdRenameTrack'), () => {
      if (!part.exampleId) {
        const matchedExample = ARRANGER_EXAMPLES.find((item) => item.title === part.name);
        if (matchedExample && (matchedExample.id !== 'everlasting-regret' || (part.midiSource && part.midiLyrics?.length))) {
          part.exampleId = matchedExample.id;
        }
      }
      part.name = name;
      if (part.midiTrackName !== undefined) part.midiTrackName = name;
    });
  }
  if (returnFocus) {
    void nextTick(() => {
      const idx = parts.value.indexOf(part);
      const buttons = trackList.value?.querySelectorAll<HTMLButtonElement>('.track-select-area');
      const targetBtn = idx >= 0 ? buttons?.[idx] : trackList.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      targetBtn?.focus({ preventScroll: true });
    });
  }
}

function renameKey(event: KeyboardEvent, part: VoiceDraft) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter' && event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  finishRename(part, event.key === 'Enter', true);
}

const voicePopup = ref<HTMLElement>();
const voicePopupAnchor = shallowRef<HTMLButtonElement>();
const voicePopupPosition = ref({ left: '8px', top: '8px', arrow: '50%', above: true });
const phonationPopup = ref<HTMLElement>();
const phonationPopupAnchor = shallowRef<HTMLElement>();
const phonationPopupPosition = ref({ left: '8px', top: '8px', arrow: '50%', above: false });
const lyricsPanelWidth = ref(384);
const ipaColumnWidth = ref(70);
const roll = ref<InstanceType<typeof AlignedPianoRoll>>();
const leftTable = ref<HTMLElement>();
const rollToolbarRef = ref<HTMLElement | null>(null);
const rollMoreTriggerRef = ref<HTMLElement | null>(null);
const rollMorePopoverRef = ref<HTMLElement | null>(null);
const rollMoreOpen = ref(false);
const rollToolbarWidth = ref(1200);
let rollToolbarObserver: ResizeObserver | undefined;
const equalizeTriggerRef = ref<HTMLElement | null>(null);
const equalizeAnchorEl = shallowRef<HTMLElement | null>(null);
const equalizePopoverRef = ref<HTMLElement | null>(null);
const equalizeMenuOpen = ref(false);
const equalizeMenuPos = ref({ left: '12px', top: '120px' });
const equalizeScope = ref<'range' | 'all'>('all');
const equalizeExclude = ref<EqualizePhoneExcludeOptions>({ ...DEFAULT_EQUALIZE_PHONE_EXCLUDE });
const checkedCodaTriggerRef = ref<HTMLElement | null>(null);
const checkedCodaAnchorEl = shallowRef<HTMLElement | null>(null);
const checkedCodaPopoverRef = ref<HTMLElement | null>(null);
const checkedCodaMenuOpen = ref(false);
const checkedCodaMenuPos = ref({ left: '12px', top: '120px' });
const consLeadTriggerRef = ref<HTMLElement | null>(null);
const consLeadAnchorEl = shallowRef<HTMLElement | null>(null);
const consLeadPopoverRef = ref<HTMLElement | null>(null);
const consLeadMenuOpen = ref(false);
const consLeadMenuPos = ref({ left: '12px', top: '120px' });
const dictTriggerRef = ref<HTMLElement | null>(null);
const dictPopoverRef = ref<HTMLElement | null>(null);
const dictMenuOpen = ref(false);
const dictMenuPos = ref({ left: '12px', top: '120px' });
const busyLyrics = ref(false);
const rendering = ref<VoiceAction | null>(null);
const renderedVoice = shallowRef<RenderedVoice | undefined>();
const voiceJobs = new Map<string, VoiceRenderJob>();
const syllableAudio = new Map<string, { signature: string; audio: AudioBuffer; startSmp: number }>();

let pronunciationRequest = 0;
let alive = true;
let knownExternalStamp = clipSignatureStamp(store.project.value.clips[clipId.value]);

function scrollLeftTableRow(id: string) {
  const table = leftTable.value;
  if (!id || !table) return;
  const row = table.querySelector<HTMLElement>(`[data-lyric-row="${CSS.escape(id)}"]`);
  if (!row) return;
  const rect = table.getBoundingClientRect();
  const word = row.getBoundingClientRect();
  const scale = Math.max(0.01, rect.height / Math.max(1, table.offsetHeight));
  const head = table.querySelector('thead')?.getBoundingClientRect().height ?? 0;
  const pad = 4;
  if (word.top < rect.top + head + pad) {
    table.scrollTop += (word.top - rect.top - head - pad) / scale;
  } else if (word.bottom > rect.bottom - pad) {
    table.scrollTop += (word.bottom - rect.bottom + pad) / scale;
  }
}

function locateRow(rowId: string, focusIpaInput = false) {
  if (!rowId) return;
  activeRowId.value = rowId;
  activeNoteIndex.value = 0;
  scrollLeftTableRow(rowId);
  roll.value?.showRow(rowId);
  if (focusIpaInput) {
    void nextTick(() => {
      const inp = leftTable.value?.querySelector<HTMLInputElement>(
        `[data-lyric-row="${CSS.escape(rowId)}"] input.ipa-input`,
      );
      inp?.focus();
      inp?.select();
    });
  }
}

function toggleRollMore() {
  rollMoreOpen.value = !rollMoreOpen.value;
}

function toggleDictMenu() {
  dictMenuOpen.value = !dictMenuOpen.value;
  if (dictMenuOpen.value) {
    void nextTick(() => {
      positionDictPopover();
      void nextTick(positionDictPopover);
    });
  }
}

function positionDictPopover() {
  const trigger = dictTriggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const popW = Math.min(348, window.innerWidth - 24);
  const popH = Math.min(window.innerHeight - 24, dictPopoverRef.value?.getBoundingClientRect().height || 450);
  const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left));
  const top = rect.bottom + popH + 12 <= window.innerHeight
    ? rect.bottom + 6
    : Math.max(12, rect.top - popH - 6);
  dictMenuPos.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

const vocalTracks = computed(() => stageAudioSettings(store.project.value).filter((track) => isStageVocalTrack(track.id)));
const targetOptions = computed(() =>
  vocalTracks.value.map((track) => ({ value: track.id, label: `${track.id.toUpperCase()} ${track.name}` })),
);
const target = ref<StageAudioTrack>(
  sourceTrack && targetOptions.value.some((option) => option.value === sourceTrack)
    ? sourceTrack
    : targetOptions.value.find((option) => option.value === 'a2')?.value ?? targetOptions.value[0]?.value ?? 'a1',
);
const tonicOptions = Object.keys(TONIC_MIDI).map((value) => ({ value, label: `1 = ${value}` }));

const meterOptions: ReadonlyArray<{ value: MeterKey; label: string; numerator: 2 | 3 | 4 | 6; denominator: 4 | 8 }> = [
  { value: '2/4', label: '2/4', numerator: 2, denominator: 4 },
  { value: '3/4', label: '3/4', numerator: 3, denominator: 4 },
  { value: '4/4', label: '4/4', numerator: 4, denominator: 4 },
  { value: '6/8', label: '6/8', numerator: 6, denominator: 8 },
];

const activeMeterKey = computed<MeterKey>(() => {
  const m = active.value.meters?.[0];
  if (m) {
    const key = `${m.numerator}/${m.denominator}` as MeterKey;
    if (meterOptions.some((o) => o.value === key)) return key;
  }
  const b = active.value.beatsPerMeasure ?? 4;
  return b === 2 ? '2/4' : b === 3 ? '3/4' : b === 6 ? '6/8' : '4/4';
});

function updateMeter(val: string | number) {
  const opt = meterOptions.find((o) => o.value === String(val));
  if (!opt || opt.value === activeMeterKey.value) return;
  editArranger(t('studio.arranger.cmdChangeMeter'), () => {
    active.value.beatsPerMeasure = opt.numerator;
    const rest = (active.value.meters ?? []).filter((m) => m.beat > 0);
    active.value.meters = [{ beat: 0, numerator: opt.numerator, denominator: opt.denominator }, ...rest];
  });
}

function effectivePartDictionaryId(part?: Pick<VoiceDraft, 'dictionaryId'>): string {
  return readingStandard(part?.dictionaryId ?? standard.value);
}

const activeDictionaryId = computed(() => effectivePartDictionaryId(active.value));
const arrangerDictionaryOptions = computed(() => buildArrangerDictionaryOptions());
const arrangerDialectOptions = computed(() => buildArrangerDialectOptions());
const pinnedQuickDictionaries = computed(() =>
  listAllPinnedDictionaries().map((info) => ({
    id: mandarinStandardFromDictionaryId(info.id) ?? info.id,
    name: info.name,
  })),
);
const personalOverrideBookOptions = computed(() =>
  personalOverrideBooks.value.map((book) => ({
    value: book.id,
    label: `${book.name} (${userLexiconBookEntryCount(book)})`,
  })),
);
const ltcDictionaryOptions = computed(() => [
  ...HISTORICAL_CHINESE_SCHEMES
    .filter((s) => !isDictionarySuperseded(s.dictId))
    .map((s) => ({
      value: s.dictId,
      label: s.name,
      keywords: `${s.shortLabel} ${s.defaultAliases.join(' ')} ${s.storageKind === 'qieyun' ? '切韵音系 广韵' : ''}`.trim(),
    })),
  ...userLexiconBooks.value
    .filter((b) => isBookCompatibleWithLanguage(b, 'ltc'))
    .map((book) => ({ value: book.id, label: t('studio.dict.extHistoricalItem', { name: book.name }) })),
]);
const missingSaveTargetBookName = computed(() => {
  const ctx = resolveRowLexiconContext({ language: selectedMissingRow.value?.language }, activeDictionaryId.value);
  if (ctx.bookId) {
    return userLexiconBooks.value.find((b) => b.id === ctx.bookId)?.name ?? activeUserLexiconBook.value.name;
  }
  return activeUserLexiconBook.value.name;
});
const selectedDialectDictionaryId = computed(() => {
  if (isDialectArrangerDictionary(activeDictionaryId.value)) {
    return activeDictionaryId.value;
  }
  const pref = dictionaryPrefs.value.dialectPackId || '';
  if (pref && arrangerDialectOptions.value.some((opt) => opt.value === pref)) {
    return pref;
  }
  return arrangerDialectOptions.value[0]?.value ?? DEFAULT_DIALECT_DICTIONARY_ID;
});
const dictionaryLabel = computed(() => arrangerDictionaryShortLabel(activeDictionaryId.value));
const dictionaryFullName = computed(() => arrangerDictionaryFullName(activeDictionaryId.value));

const enDictionarySelectValue = computed(() => {
  const id = routedLanguageDictionaryId('en');
  if (id === 'english') return dictionaryPrefs.value.enMode === 'cmudict-only' ? 'english:only' : 'english:personal';
  return `book:${id}`;
});
const enDictionaryOptions = computed(() => [
  { value: 'english:personal', label: t('studio.arranger.dictEnPersonal') },
  { value: 'english:only', label: t('studio.arranger.dictEnOnly') },
  ...userLexiconBooks.value
    .filter((b) => isBookCompatibleWithLanguage(b, 'en'))
    .map((book) => ({ value: `book:${book.id}`, label: t('studio.arranger.dictPersonalFirst', { name: book.name }) })),
]);

const jaDictionarySelectValue = computed(() => {
  const id = routedLanguageDictionaryId('ja');
  if (id === 'kana') return dictionaryPrefs.value.jaMode === 'standard-only' ? 'kana:only' : 'kana:personal';
  if (id === 'japanese') return dictionaryPrefs.value.jaMode === 'standard-only' ? 'japanese:only' : 'japanese:personal';
  return `book:${id}`;
});
const jaDictionaryOptions = computed(() => [
  { value: 'japanese:personal', label: t('studio.arranger.dictJaMfaPersonal') },
  { value: 'japanese:only', label: t('studio.arranger.dictJaMfaOnly') },
  { value: 'kana:personal', label: t('studio.arranger.dictJaKanaPersonal') },
  { value: 'kana:only', label: t('studio.arranger.dictJaKanaOnly') },
  ...userLexiconBooks.value
    .filter((b) => isBookCompatibleWithLanguage(b, 'ja'))
    .map((book) => ({ value: `book:${book.id}`, label: t('studio.arranger.dictPersonalFirst', { name: book.name }) })),
]);

function buildPartDictionaryKey(
  part: Pick<VoiceDraft, 'primaryLang' | 'secondaryLang' | 'dictionaryId'>,
  dictId = effectivePartDictionaryId(part),
): string {
  const resolved = resolveArrangerDictionary(dictId);
  const effectiveBook = resolved.personalBook ?? activeUserLexiconBook.value;
  const maxEntryUpdated = Object.values(effectiveBook.entries).reduce(
    (max, entry) => Math.max(max, entry.updatedAt ?? 0),
    0,
  );
  return JSON.stringify([
    resolved.id,
    dictionaryPrefs.value.zhUsePersonal,
    dictionaryPrefs.value.zhDictionaryId,
    dictionaryPrefs.value.enMode,
    dictionaryPrefs.value.enDictionaryId,
    dictionaryPrefs.value.jaMode,
    dictionaryPrefs.value.jaDictionaryId,
    dictionaryPrefs.value.koMode,
    dictionaryPrefs.value.koDictionaryId,
    dictionaryPrefs.value.yueDictionaryId,
    dictionaryPrefs.value.ltcDictionaryId,
    effectiveBook.id,
    Object.keys(effectiveBook.entries).length,
    maxEntryUpdated,
    readingLayerFilterSignature(effectiveBook.readingFilter),
    part.primaryLang ?? 'zh',
    part.secondaryLang ?? '',
  ]);
}

const refreshingArrangerTags = ref(false);
const activePartFilterBooks = computed<UserLexiconBook[]>(() => {
  void userLexiconRevision.value;
  const books: UserLexiconBook[] = [];
  const seen = new Set<string>();
  const addBook = (b?: UserLexiconBook): void => {
    if (!b || seen.has(b.id)) return;
    seen.add(b.id);
    books.push(b);
  };
  const resolved = resolveArrangerDictionary(activeDictionaryId.value);
  addBook(resolved.personalBook);
  const lyrics = active.value?.lyrics ?? '';
  if (lyrics.includes('【')) {
    const split = splitTextByDictionaryDirectives(lyrics, null);
    for (const seg of split.segments) {
      const managed = findManagedDictionary(seg.directive?.dictionaryId);
      if (managed?.kind === 'personal') addBook(managed.book);
    }
  }
  return books;
});

const activePartReadingFilterContext = computed(() =>
  inspectBooksReadingFilterContext(activePartFilterBooks.value),
);

const activePartReadingFilter = computed<ReadingLayerFilter>(() => {
  const first = activePartReadingFilterContext.value.taggedBooks[0];
  return first?.readingFilter ?? DEFAULT_READING_LAYER_FILTER;
});

const activePartReadingFilterLabel = computed(() => {
  const list = activePartReadingFilterContext.value.taggedBooks.length
    ? activePartReadingFilterContext.value.taggedBooks
    : activePartReadingFilterContext.value.legacyMcpBooks;
  if (!list.length) return '';
  if (list.length === 1) return list[0].sourceMeta?.shortName || list[0].name;
  return t('research.readingFilter.multiBooks', { count: list.length });
});

function onUpdateArrangerReadingFilter(next: ReadingLayerFilter): void {
  const targets = activePartReadingFilterContext.value.taggedBooks;
  if (!targets.length) return;
  for (const book of targets) {
    setUserLexiconBookReadingFilter(book.id, next);
  }
  if (active.value && active.value.rows.some((r) => !r.instrumental)) {
    void refreshVocalPartsForDictionary(t('studio.arranger.cmdReadingFilter'), {
      targetParts: [active.value],
    });
  }
}

async function onRefreshArrangerMcpTags(): Promise<void> {
  if (refreshingArrangerTags.value) return;
  const targets = [...activePartReadingFilterContext.value.legacyMcpBooks];
  if (!targets.length) return;
  refreshingArrangerTags.value = true;
  let totalTagged = 0;
  try {
    for (const book of targets) {
      const res = await refreshPinnedMcpDictBook(book.id);
      totalTagged += res.taggedEntries;
    }
    store.pushToast(
      t('research.readingFilter.toastRefreshed', { count: totalTagged }),
      'success',
      3200,
    );
    if (active.value && active.value.rows.some((r) => !r.instrumental)) {
      void refreshVocalPartsForDictionary(t('studio.arranger.cmdReadingFilter'), {
        targetParts: [active.value],
      });
    }
  } catch (err) {
    store.pushToast(
      err instanceof Error ? err.message : t('research.readingFilter.toastRefreshErr'),
      'warning',
      4200,
    );
  } finally {
    refreshingArrangerTags.value = false;
  }
}

function arrangerChoiceOptionLabel(row: LyricRow, choice: string): string | undefined {
  void userLexiconRevision.value;
  const badge = lookupReadingCandidateBadgeFromBooks(row.char, choice, activePartFilterBooks.value);
  return badge ? `${choice} · ${badge}` : undefined;
}

function applyExampleReadingOverridesIfMatched(
  part: VoiceDraft,
  sourceText: string,
  rows: LyricRow[],
  dictId: string,
): LyricRow[] {
  if ((part.primaryLang && part.primaryLang !== 'zh') || !isMandarinArrangerDictionary(dictId)) {
    return rows;
  }
  const song =
    getArrangerExample(part.exampleId)
    ?? ARRANGER_EXAMPLES.find((ex) => Boolean(ex.lyrics) && ex.lyrics === sourceText);
  if (!song?.readingOverrides || song.lyrics !== sourceText) {
    return rows;
  }
  return applyMandarinReadingOverrides(rows, song.readingOverrides, dictId);
}

async function refreshVocalPartsForDictionary(
  label: string,
  opts: {
    prevStandard?: string;
    nextStandard?: string;
    targetParts?: VoiceDraft[];
    languageChanged?: boolean;
    nextPrimaryLang?: LyricsLanguage;
    nextSecondaryLang?: LyricsLanguage | '';
    onCommit?: () => void;
  },
) {
  const prevStandard = opts.prevStandard ?? activeDictionaryId.value;
  const nextStandard = opts.nextStandard ?? activeDictionaryId.value;
  const candidates = (opts.targetParts ?? parts.value).filter(
    (p) => !p.locked && p.rows.some((r) => !r.instrumental),
  );
  if (!candidates.length) {
    if (opts.onCommit && !active.value.locked) {
      if (editArranger(label, opts.onCommit) && opts.nextStandard && opts.nextStandard !== prevStandard) {
        store.pushToast(t('studio.arranger.toastSwitchedDict', { name: arrangerDictionaryFullName(opts.nextStandard) }), 'info', 1800);
      }
    } else if (active.value.locked && active.value.rows.some((r) => !r.instrumental)) {
      store.pushToast(t('studio.arranger.toastLockedDict'), 'info', 2400);
    }
    return;
  }

  const keepToneWhenMissing =
    !opts.languageChanged &&
    isMandarinArrangerDictionary(prevStandard) &&
    isMandarinArrangerDictionary(nextStandard);
  const request = ++pronunciationRequest;
  busyLyrics.value = true;

  try {
    const updates: Array<{ part: VoiceDraft; merged: LyricRow[]; changedCount: number; unresolvedCount: number; dictKey: string }> = [];
    for (const part of candidates) {
      const oldVocal = part.rows.filter((r) => !r.instrumental);
      const sourceText = part.appliedLyrics.trim() || buildLyricsTextFromRows(oldVocal);
      if (!sourceText.trim()) continue;
      const targetPrimary = part === active.value && opts.nextPrimaryLang !== undefined
        ? opts.nextPrimaryLang
        : part.primaryLang;
      const targetSecondary = part === active.value && opts.nextSecondaryLang !== undefined
        ? opts.nextSecondaryLang
        : part.secondaryLang;
      const targetDict = part === active.value && opts.nextStandard
        ? opts.nextStandard
        : effectivePartDictionaryId(part);
      const rawReadings = await analyzeLyrics(
        sourceText,
        targetDict,
        voice.value?.speaker ?? 'JD2',
        false,
        {
          primaryLang: targetPrimary,
          secondaryLang: targetSecondary,
          singing: true,
          bpm: bpm.value,
        },
      );
      if (!alive || request !== pronunciationRequest) return;
      const readings = applyExampleReadingOverridesIfMatched(
        { ...part, primaryLang: targetPrimary },
        sourceText,
        rawReadings,
        targetDict,
      );
      const merged = rebindLyrics(oldVocal, readings, {
        refreshIpa: true,
        keepToneWhenMissing,
      });
      const changedCount = merged.reduce(
        (count, row, idx) => count + (oldVocal[idx]?.ipa !== row.ipa ? 1 : 0),
        0,
      );
      const unresolvedCount = merged.reduce(
        (count, row) => count + (!row.instrumental && !row.ipa.trim() ? 1 : 0),
        0,
      );
      updates.push({
        part,
        merged,
        changedCount,
        unresolvedCount,
        dictKey: buildPartDictionaryKey(
          { primaryLang: targetPrimary, secondaryLang: targetSecondary, dictionaryId: targetDict },
          targetDict,
        ),
      });
    }
    if (!alive || request !== pronunciationRequest) return;

    const totalChanged = updates.reduce((sum, u) => sum + u.changedCount, 0);
    const totalUnresolved = updates.reduce((sum, u) => sum + u.unresolvedCount, 0);
    const committed = editArranger(label, () => {
      opts.onCommit?.();
      for (const { part, merged, dictKey } of updates) {
        part.rows = merged;
        part.appliedDictionaryKey = dictKey;
        const validIds = new Set(merged.map((r) => r.id));
        part.events = part.events.map((ev) =>
          ev.lyricId && !validIds.has(ev.lyricId) ? { ...ev, lyricId: undefined } : ev,
        );
        if (part === active.value && !part.rows.some((r) => r.id === activeRowId.value)) {
          activeRowId.value = part.rows[0]?.id ?? null;
          activeNoteIndex.value = 0;
        }
        invalidatePartVoiceCache(part);
      }
      scoreDraft.value = null;
      stopVoicePreview();
      stopInstrumentPreview();
      mirrorPrimaryPartToProjectClip();
    });
    if (committed) {
      const targetName = arrangerDictionaryFullName(opts.nextStandard ?? activeDictionaryId.value);
      if (totalUnresolved > 0) {
        store.pushToast(
          t('studio.arranger.toastDictUpdatedWithMissing', { name: targetName, changed: totalChanged, missing: totalUnresolved }),
          'info',
          3000,
        );
      } else if (totalChanged > 0) {
        store.pushToast(
          opts.languageChanged
            ? t('studio.arranger.toastLangUpdatedIpa', { changed: totalChanged })
            : t('studio.arranger.toastDictUpdatedIpa', { name: targetName, changed: totalChanged }),
          'success',
          2200,
        );
      } else if (opts.nextStandard && opts.nextStandard !== prevStandard) {
        store.pushToast(t('studio.arranger.toastSwitchedDict', { name: targetName }), 'info', 1800);
      }
    }
  } catch (error) {
    if (request === pronunciationRequest) {
      store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastDictReparseFailed'), 'warning');
    }
  } finally {
    if (request === pronunciationRequest) busyLyrics.value = false;
  }
}

function syncDictionaryPrefsForSelection(dictId: string): void {
  const resolved = resolveArrangerDictionary(dictId);
  if (resolved.kind === 'mandarin') {
    updateDictionaryPrefs({ zhStandard: resolved.mandarinStandard, zhDictionaryId: `mandarin:${resolved.mandarinStandard}` });
  } else if (resolved.kind === 'historical') {
    updateDictionaryPrefs({ ltcDictionaryId: resolved.id });
  } else if (resolved.kind === 'sinitic' || resolved.kind === 'dialect' || resolved.kind === 'preset') {
    updateDictionaryPrefs({ dialectPackId: resolved.id });
  } else if (resolved.kind === 'cantonese') {
    updateDictionaryPrefs({ yueDictionaryId: '', dialectPackId: resolved.id });
  } else if (resolved.kind === 'japanese' || resolved.kind === 'kana') {
    updateDictionaryPrefs({ jaDictionaryId: resolved.id });
  } else if (resolved.kind === 'korean') {
    updateDictionaryPrefs({ koDictionaryId: BUILTIN_KOREAN_ID });
  } else if (resolved.kind === 'personal' && resolved.personalBook) {
    if (isPersonalOverrideBook(resolved.personalBook)) {
      updateDictionaryPrefs({ activeBookId: resolved.personalBook.id });
    } else if (isStandaloneHistoricalBook(resolved.personalBook)) {
      updateDictionaryPrefs({ ltcDictionaryId: resolved.personalBook.id });
    } else if (isDialectArrangerDictionary(resolved.id)) {
      updateDictionaryPrefs({ dialectPackId: resolved.id });
    }
  }
}

function onStandardChange(val: string | number) {
  const next = readingStandard(String(val));
  const prev = activeDictionaryId.value;
  if (next === prev && active.value.dictionaryId === next) return;
  syncDictionaryPrefsForSelection(next);
  const resolved = resolveArrangerDictionary(next);
  const currentPrimary = active.value.primaryLang ?? 'zh';
  const nextPrimaryLang: LyricsLanguage = resolved.impliedPrimaryLang ?? currentPrimary;
  const nextSecondaryLang: LyricsLanguage | '' =
    active.value.secondaryLang === nextPrimaryLang ? '' : (active.value.secondaryLang ?? '');
  const languageChanged = nextPrimaryLang !== currentPrimary;
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdSwitchDict'), {
    prevStandard: prev,
    nextStandard: next,
    targetParts: [active.value],
    languageChanged,
    nextPrimaryLang,
    nextSecondaryLang,
    onCommit: () => {
      for (const p of parts.value) {
        if (p !== active.value && p.dictionaryId === undefined && p.rows.some((r) => !r.instrumental)) {
          p.dictionaryId = prev;
        }
      }
      active.value.dictionaryId = next;
      active.value.primaryLang = nextPrimaryLang;
      active.value.secondaryLang = nextSecondaryLang;
      standard.value = next;
    },
  });
}

function onDictionaryPrefChange(patch: Parameters<typeof updateDictionaryPrefs>[0]) {
  updateDictionaryPrefs(patch);
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdUpdateDictPrefs'), {});
}

function onEnDictionaryChange(val: string): void {
  if (val === 'english:only') {
    onDictionaryPrefChange({ enDictionaryId: 'english', enMode: 'cmudict-only' });
  } else if (val === 'english:personal') {
    onDictionaryPrefChange({ enDictionaryId: 'english', enMode: 'cmudict-personal' });
  } else if (val.startsWith('book:')) {
    onDictionaryPrefChange({ enDictionaryId: val.slice(5), enMode: 'cmudict-personal' });
  }
}

function onJaDictionaryChange(val: string): void {
  const prevDict = activeDictionaryId.value;
  let nextTrackDict: string | undefined;
  if (val === 'japanese:only') {
    updateDictionaryPrefs({ jaDictionaryId: 'japanese', jaMode: 'standard-only' });
    if (prevDict === 'kana') nextTrackDict = 'japanese';
  } else if (val === 'japanese:personal') {
    updateDictionaryPrefs({ jaDictionaryId: 'japanese', jaMode: 'standard-personal' });
    if (prevDict === 'kana') nextTrackDict = 'japanese';
  } else if (val === 'kana:only') {
    updateDictionaryPrefs({ jaDictionaryId: 'kana', jaMode: 'standard-only' });
    if (prevDict === 'japanese') nextTrackDict = 'kana';
  } else if (val === 'kana:personal') {
    updateDictionaryPrefs({ jaDictionaryId: 'kana', jaMode: 'standard-personal' });
    if (prevDict === 'japanese') nextTrackDict = 'kana';
  } else if (val.startsWith('book:')) {
    updateDictionaryPrefs({ jaDictionaryId: val.slice(5), jaMode: 'standard-personal' });
  }
  if (nextTrackDict) {
    onStandardChange(nextTrackDict);
    return;
  }
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdUpdateJaPrefs'), {});
}

function onLtcDictionaryPrefChange(val: string): void {
  const nextLtc = val || DEFAULT_HISTORICAL_CHINESE_ID;
  updateDictionaryPrefs({ ltcDictionaryId: nextLtc });
  const currentResolved = resolveArrangerDictionary(activeDictionaryId.value);
  if (active.value.primaryLang === 'ltc' || currentResolved.historicalScheme !== null) {
    onStandardChange(nextLtc);
    return;
  }
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdUpdateLtcPrefs'), {
    targetParts: [active.value],
  });
}

function onDialectDictionaryPrefChange(val: string): void {
  const nextDia = val || arrangerDialectOptions.value[0]?.value || DEFAULT_DIALECT_DICTIONARY_ID;
  updateDictionaryPrefs({ dialectPackId: nextDia });
  if (isDialectArrangerDictionary(activeDictionaryId.value)) {
    onStandardChange(nextDia);
  }
}

function onActiveBookPrefChange(val: string): void {
  const currentResolved = resolveArrangerDictionary(activeDictionaryId.value);
  if (currentResolved.kind === 'personal' && isPersonalOverrideBook(currentResolved.personalBook)) {
    onStandardChange(val);
    return;
  }
  onDictionaryPrefChange({ activeBookId: val });
}

function isRowSavedInLexicon(row: LyricRow): boolean {
  if (!row.char.trim() || !row.ipa.trim()) return false;
  const ctx = resolveRowLexiconContext({ language: row.language }, activeDictionaryId.value);
  const entry = lookupUserLexiconReading({ ...row, word: row.char }, ctx.standard, ctx.bookId, ctx.bypassPrefGate)
    ?? (ctx.bookId ? lookupUserLexiconReading({ ...row, word: row.char }, undefined, ctx.bookId, ctx.bypassPrefGate) : undefined);
  if (!entry) return false;
  const clean = row.ipa.trim().replace(/^\[|\]$/gu, '');
  return entry.ipaJoined === clean || entry.ipaPhones.join('') === splitIpaToPhonemes(clean).join('');
}

function saveRowToUserLexicon(row: LyricRow) {
  const phones = splitIpaToPhonemes(row.ipa);
  if (!phones.length) {
    store.pushToast(t('studio.arranger.toastFillValidIpa', { char: row.char }), 'warning');
    return;
  }
  const spk = voice.value?.speaker ?? 'JD2';
  const segmentPoses = phones.map((sym) => {
    const full = getFullPoseForIpa(sym, undefined, spk);
    return {
      ipa: sym,
      params19: [...full.params19],
      extras: { ...full.extras },
    };
  });
  const index = vocalRows.value.findIndex((r) => r.id === row.id);
  const actual = phonePlan.value?.syllables[phonePlan.value.syllable_order[index]];
  const ctx = resolveRowLexiconContext({ language: row.language }, activeDictionaryId.value);
  const existing = lookupUserLexiconReading({ ...row, word: row.char }, ctx.standard, ctx.bookId, ctx.bypassPrefGate);
  const same = existing?.ipaPhones.join('') === phones.join('') ? existing : undefined;
  const parsedSupra = parseIpaSuprasegmentals(row.ipa);
  const saved = saveSyllableToUserLexicon({
    ...userLexiconReadingTarget({ ...row, word: row.char }, ctx.standard),
    bookId: ctx.bookId,
    ipaPhones: phones,
    toneLevels: parsedSupra.effectiveTone ?? row.tone,
    stress: parsedSupra.stress,
    preferredDurationMs: row.preferredSmp ? Math.round(samplesToMs(row.preferredSmp)) : undefined,
    note: same?.note,
    poseSetId: same?.poseSetId,
    segmentPoses: same?.segmentPoses ?? segmentPoses,
    segmentDurationsSmp: actual?.segments.map((p) => p.end_smp - p.start_smp),
  });
  if (saved) {
    if (!row.choices.includes(saved.ipaJoined)) {
      row.choices = [saved.ipaJoined, ...row.choices];
    }
    const unit = saved.syllableIndex === undefined ? '' : t('studio.arranger.unitSyllable', { index: saved.syllableIndex + 1 });
    store.pushToast(t('studio.arranger.toastSavedLexicon', { word: saved.word, unit, ipa: saved.ipaJoined }), 'success', 2200);
  } else {
    store.pushToast(t('studio.arranger.toastSaveLexiconFailed'), 'warning');
  }
}

function voiceRowsFor(part: VoiceDraft) {
  const bound = new Set(part.events.map((note) => note.lyricId).filter(Boolean));
  return part.rows.filter((row) => !row.instrumental && bound.has(row.id));
}

function compileActiveVoice(id: string, voiceId: string, opts?: { allowMissingIpaPlaceholder?: boolean }) {
  return compileVoicePart(id, voiceId, active.value, timing.value, opts);
}

function compileVoicePart(
  id: string,
  voiceId: string,
  part: VoiceDraft,
  timeline: ReturnType<typeof timingForPart>,
  opts?: { allowMissingIpaPlaceholder?: boolean },
) {
  const speaker = store.project.value.voices[voiceId];
  const notes = vocalNotesOf(timeline);
  const rows = voiceRowsFor(part);
  const lyricText = rows.length < part.rows.filter((row) => !row.instrumental).length
    ? rows.map((row) => row.char).join(rows.some((row) => row.language === 'en') ? ' ' : '')
    : part.appliedLyrics;
  const formatted = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
  return compileArrangement({
    ok: true,
    issueMsg: '',
    notes,
    endSmp: timeline.endSmp,
    voice: {
      rows: rows.map((row) => ({ ...row, readingChoices: row.choices })),
      lyricsText: lyricText,
      fullScoreStr: formatted.full,
    },
  }, {
    clipId: id,
    speakerId: voiceId,
    speaker: speaker?.speaker,
    bpm: bpm.value,
    tonic: tonic.value,
    notation: notation.value,
    language: store.project.value.clips[clipId.value]?.source?.lang,
    readingStandard: effectivePartDictionaryId(part),
    referenceHz: speaker?.f0_ref_hz ?? 165,
    leadEnabled: part.consonantLead !== false,
    leadMs: LEAD_MS,
    biasMs: 0,
    consonantLeadPolicy: part.consonantLeadPolicy,
    checkedCodaPolicy: part.checkedCodaPolicy,
    dampingRate: part.dampingRate ?? PORTAMENTO_RATE.initial,
    pitchPins: restrictArrangerPitchPins(part.pitchPins ?? [], notes),
    vibrato: true,
    vibratoCents: part.vibratoCents,
    renderBreath: part.renderBreath !== false,
    allowMissingIpaPlaceholder: opts?.allowMissingIpaPlaceholder,
    perturbation: part.flutter !== undefined || part.shimmer !== undefined
      ? { flutter: part.flutter ?? 0, shimmer: part.shimmer ?? 0, seed: 20261125 }
      : undefined,
  });
}

// Keep arranger clip mirror in `store.project.value.clips[clipId]` always in sync for unified `events` tracks so AI tools read current state
function mirrorPrimaryPartToProjectClip() {
  const part = voiceRowsFor(active.value).length > 0
    ? active.value
    : parts.value.find((p) => voiceRowsFor(p).length > 0 || p.rows.length > 0) ?? parts.value[0];
  const targetClip = store.project.value.clips[clipId.value];
  if (!targetClip) return;
  if (!part) {
    store.project.value.clips[clipId.value] = {
      ...targetClip,
      start_smp: 0,
      end_smp: 0,
      syllable_order: [],
      syllables: {},
      source: {
        score_notation: notation.value,
        score_tonic: tonic.value,
        score_bpm: bpm.value,
        transcription: 'jianpu-arranger',
      },
    };
    knownExternalStamp = clipSignatureStamp(store.project.value.clips[clipId.value]);
    return;
  }

  const partTimeline = part === active.value ? timing.value : timingForPart(part);
  const formatted = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
  part.scoreEditor = formatted.full;
  part.appliedScoreEditor = formatted.full;

  const partVocalRows = voiceRowsFor(part);
  const partNotes = vocalNotesOf(partTimeline);
  const allUnscoredRows = part.rows.filter((r) => !r.instrumental);

  if (partNotes.length > 0 && partVocalRows.length > 0 && !partVocalRows.some((r) => !r.ipa.trim())) {
    const compiled = compileVoicePart(clipId.value, speakerId.value, part, partTimeline);
    if (compiled.clip) {
      const controls = compiled.clip.annotation_controls;
      store.project.value.clips[clipId.value] = {
        ...compiled.clip,
        asset_id: targetClip.asset_id,
        annotation_controls: withArrangerPitchPins(
          {
            ...targetClip.annotation_controls,
            phonation_anchor_order: controls?.phonation_anchor_order ?? [],
            phonation_anchors: controls?.phonation_anchors ?? {},
            vibrato: controls?.vibrato,
            perturbation: controls?.perturbation,
          },
          part.pitchPins ?? [],
        ),
      };
      knownExternalStamp = clipSignatureStamp(store.project.value.clips[clipId.value]);
      return;
    }
  }

  // Instrumental-only or lyrics-without-notes mirror so AI `project_summary` & `compile_score` always see current state
  if (allUnscoredRows.length === 0) {
    store.project.value.clips[clipId.value] = {
      ...targetClip,
      start_smp: 0,
      end_smp: partTimeline.endSmp,
      syllable_order: [],
      syllables: {},
      source: {
        score: formatted.full || undefined,
        score_notation: notation.value,
        score_tonic: tonic.value,
        score_bpm: bpm.value,
        transcription: 'jianpu-arranger',
      },
    };
    knownExternalStamp = clipSignatureStamp(store.project.value.clips[clipId.value]);
    return;
  }

  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  let cursor = 0;
  const spk = voice.value?.speaker ?? 'JD2';
  allUnscoredRows.forEach((row, idx) => {
    const sid = `syl_${idx + 1}`;
    const dur = Math.max(msToSamples(120), row.preferredSmp ?? msToSamples(240));
    const phones = row.ipa.trim() ? splitIpaToPhonemes(row.ipa) : ['ə'];
    const segs = phones.map((sym, pIdx) => {
      const s0 = cursor + Math.round((dur * pIdx) / phones.length);
      const s1 = pIdx === phones.length - 1 ? cursor + dur : cursor + Math.round((dur * (pIdx + 1)) / phones.length);
      const full = getFullPoseForIpa(sym, undefined, spk);
      return {
        id: `${sid}_seg_${pIdx}`,
        ipa: sym,
        start_smp: s0,
        end_smp: s1,
        role: (pIdx === 0 && phones.length > 1 ? 'onset' : 'nucleus') as Syllable['segments'][number]['role'],
        elastic: pIdx > 0 || phones.length === 1,
        voiced: true,
        params: [...full.params19],
      };
    });
    syllableOrder.push(sid);
    syllables[sid] = {
      id: sid,
      text: row.char,
      ipa: phones,
      nucleus_index: Math.min(phones.length - 1, phones.length > 1 ? 1 : 0),
      tone_levels: row.tone,
      reading_candidates: row.choices.map((c) => (c.startsWith('[') ? c : `[${c}]`)),
      start_smp: cursor,
      end_smp: cursor + dur,
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments: segs,
      targets: [],
      overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
    };
    cursor += dur;
  });
  store.project.value.clips[clipId.value] = {
    ...targetClip,
    annotation_controls: withArrangerPitchPins(targetClip.annotation_controls, part.pitchPins ?? []),
    start_smp: 0,
    end_smp: cursor,
    source: {
      ...targetClip.source,
      lyrics: part.appliedLyrics,
      score: formatted.full || undefined,
      score_notation: notation.value,
      score_tonic: tonic.value,
      score_bpm: bpm.value,
      reading_standard: effectivePartDictionaryId(part),
    },
    syllable_order: syllableOrder,
    syllables,
  };
  knownExternalStamp = clipSignatureStamp(store.project.value.clips[clipId.value]);
}

function hydrateFromExternalClip(targetId: string, force = false) {
  const extClip = store.project.value.clips[targetId];
  if (!extClip) return false;
  const nextStamp = clipSignatureStamp(extClip);
  if (!force && nextStamp === knownExternalStamp) return false;
  knownExternalStamp = nextStamp;

  stopInstrumentPreview();
  renderedVoice.value = undefined;
  arrangerDrafts.delete(buildDraftKey(store.project.value.id, targetId));

  if (extClip.source?.score_tonic) tonic.value = extClip.source.score_tonic;
  const nextBpm = extClip.source?.score_bpm ?? store.project.value.settings.tempo_map[0]?.bpm;
  if (nextBpm && Number.isFinite(nextBpm)) bpm.value = nextBpm;
  if (isScoreNotationId(extClip.source?.score_notation)) {
    notation.value = extClip.source.score_notation;
  }
  if (extClip.source?.reading_standard) {
    standard.value = readingStandard(extClip.source.reading_standard);
  }

  const prevMain = parts.value[0];
  const preserveRecon = prevMain?.reconstructedRef && prevMain.rows.length === extClip.syllable_order.length
    ? prevMain.reconstructedRef
    : undefined;
  const refreshedMain = buildVoicePartFromSource(
    extClip,
    tonic.value,
    bpm.value,
    notation.value,
    prevMain?.referenceF0Points,
    preserveRecon,
    preserveRecon ? 'audio-reconstruct' : inferPhraseSourceKind(extClip) ?? 'ipa-synth',
  );
  if (prevMain && preserveRecon) {
    refreshedMain.useReconstructedPose = prevMain.useReconstructedPose;
  }

  parts.value = [refreshedMain, ...parts.value.slice(1)];
  activeId.value = refreshedMain.id;
  activeRowId.value = refreshedMain.rows[0]?.id ?? null;
  activeNoteIndex.value = 0;
  scoreDraft.value = null;
  pitchTool.value = 'notes';
  pencil.value = false;
  lyricPencil.value = false;
  rangeLyrics.value = false;
  if (refreshedMain.rows.length > 0) lyricsOpen.value = true;
  void nextTick(() => roll.value?.centerPitch());
  return true;
}

function captureArrangerDraft(): StoredArrangerDraft {
  return {
    parts: parts.value.map(cloneVoiceDraft),
    active: activeId.value,
    tonic: tonic.value,
    bpm: bpm.value,
    notation: notation.value,
    standard: standard.value,
    zoom: zoom.value,
    rowHeight: rowHeight.value,
    keyLabelMode: keyLabelMode.value,
    showF0Overlay: showF0Overlay.value,
    instrument: instrument.value,
    gridDivision: gridDivision.value,
    referencePartId: referencePartId.value,
  };
}

function serializeDraftForProject(draft: StoredArrangerDraft): Record<string, unknown> {
  // Strip heavy transient m27/frames reconstructedRef buffers from JSON persistence (kept in memory in arrangerDrafts)
  const lightweight = {
    ...draft,
    parts: draft.parts.map(({ reconstructedRef: _drop, ...rest }) => rest),
  };
  return JSON.parse(JSON.stringify(lightweight)) as Record<string, unknown>;
}

function isUnlockedOperation(label: string): boolean {
  return label === t('studio.arranger.cmdToggleLock')
    || label === t('studio.arranger.cmdToggleHidden')
    || label === t('studio.arranger.cmdDuplicateTrack')
    || label === t('studio.arranger.cmdRemoveTrack')
    || label === t('studio.arranger.cmdClearTracks')
    || label === t('studio.arranger.cmdRenameTrack')
    || label === t('studio.arranger.cmdToggleMute')
    || label === t('studio.arranger.cmdToggleSolo')
    || label === t('studio.arranger.cmdAdjustGain')
    || label === t('studio.arranger.cmdImportMidi')
    || label === t('studio.arranger.cmdImportSinging', { format: 'SVP' })
    || label === t('studio.arranger.cmdImportSinging', { format: 'VSQX' })
    || label === t('studio.arranger.cmdNewInstTrack')
    || label === t('studio.arranger.cmdNewVocalTrack')
    || label === t('studio.arranger.cmdLoadExample');
}

function isAllowedWhenNoTracks(label: string): boolean {
  return label === t('studio.arranger.cmdImportMidi')
    || label === t('studio.arranger.cmdImportSinging', { format: 'SVP' })
    || label === t('studio.arranger.cmdImportSinging', { format: 'VSQX' })
    || label === t('studio.arranger.cmdNewInstTrack')
    || label === t('studio.arranger.cmdNewVocalTrack')
    || label === t('studio.arranger.cmdLoadExample');
}

function editArranger(label: string, edit: () => void, appliedEditor?: 'lyrics' | 'score') {
  if (!parts.value.length && !isAllowedWhenNoTracks(label)) {
    return false;
  }
  if (active.value.locked && !isUnlockedOperation(label)) {
    store.pushToast(t('studio.arranger.toastUnlockFirst'), 'info');
    return false;
  }
  stopMixPreview();
  const key = currentDraftKey.value;
  const before = captureArrangerDraft();
  const part = before.parts.find((item) => item.id === before.active);
  if (part && appliedEditor === 'lyrics') part.lyrics = part.appliedLyrics;
  if (part && appliedEditor === 'score') {
    part.scoreEditor = part.appliedScoreEditor ?? formatEventsAsNotation(part.events, part.rows, before.tonic, before.bpm, before.notation, leadingSmp, part.beatMap).full;
  }
  let after: StoredArrangerDraft;
  store.checkpointHistory(label, {
    undo: () => restoreArrangerDraft(key, before),
    redo: () => restoreArrangerDraft(key, after),
  });
  edit();
  skipAutoDraftPersist = false;
  after = captureArrangerDraft();
  return true;
}

function onArrangerHistory(event: Event) {
  if ((event as CustomEvent<string>).detail !== currentDraftKey.value) return;
  const draft = arrangerDrafts.get(currentDraftKey.value);
  if (!draft) return;
  stopInstrumentPreview();
  stopVoicePreview(true);
  pronunciationRequest++;
  busyLyrics.value = false;
  renderedVoice.value = undefined;
  scoreDraft.value = null;
  parts.value = draft.parts.map(cloneVoiceDraft);
  activeId.value = draft.active;
  tonic.value = draft.tonic;
  bpm.value = draft.bpm;
  notation.value = isScoreNotationId(draft.notation) ? draft.notation : DEFAULT_SCORE_NOTATION;
  standard.value = draft.standard;
  if (draft.gridDivision !== undefined) gridDivision.value = draft.gridDivision;
  if (draft.referencePartId !== undefined) referencePartId.value = draft.referencePartId;
  if (!active.value.rows.some((row) => row.id === activeRowId.value)) {
    activeRowId.value = active.value.rows[0]?.id ?? null;
    activeNoteIndex.value = 0;
  }
  activeNoteIndex.value = Math.min(activeNoteIndex.value, Math.max(0, selectedNotes.value.length - 1));
  setPlaybackCursor(cursorSmp.value);
  if (selectedRange.value && selectedRange.value.endSmp > timing.value.endSmp) selectedRange.value = undefined;
  mirrorPrimaryPartToProjectClip();
}

// Separate lightweight view-state sync from debounced project.arrangements & localStorage persistence
let persistTimer: number | undefined;
function flushProjectArrangementPersist() {
  if (persistTimer !== undefined) {
    window.clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  const draft = captureArrangerDraft();
  arrangerDrafts.set(currentDraftKey.value, draft);
  const serialized = serializeDraftForProject(draft);
  const project = store.project.value;
  project.arrangements ??= {};
  project.arrangements[clipId.value] = { version: 2, state: serialized };
  if (skipAutoDraftPersist) return;
  const ok = savePersistedArrangerDraft(currentDraftKey.value, serialized);
  lastDraftPersistFailed = !ok;
  if (!ok && !warnedDraftPersistFailed) {
    warnedDraftPersistFailed = true;
    store.pushToast(t('studio.arranger.toastDraftPersistFailed'), 'warning', 4200);
  } else if (ok) {
    warnedDraftPersistFailed = false;
  }
}

function onArrangerBeforeUnload(event: BeforeUnloadEvent) {
  flushProjectArrangementPersist();
  const hasContent = parts.value.some((p) => p.events.length > 0 || p.rows.length > 0 || p.lyrics.trim().length > 0);
  if (lastDraftPersistFailed && hasContent) {
    event.preventDefault();
    event.returnValue = '';
  }
}

watch(
  [zoom, rowHeight, keyLabelMode, showF0Overlay, instrument],
  () => {
    const existing = arrangerDrafts.get(currentDraftKey.value);
    if (existing) {
      existing.zoom = zoom.value;
      existing.rowHeight = rowHeight.value;
      existing.keyLabelMode = keyLabelMode.value;
      existing.showF0Overlay = showF0Overlay.value;
      existing.instrument = instrument.value;
    }
  },
);

watch(
  [parts, activeId, tonic, bpm, notation, standard, gridDivision, referencePartId],
  () => {
    const draft = captureArrangerDraft();
    arrangerDrafts.set(currentDraftKey.value, draft);
    if (persistTimer !== undefined) window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(flushProjectArrangementPersist, 300);
  },
  { deep: true },
);

let lastRestoredRevision = -1;

watch(
  () => [store.revision.value, store.project.value.id] as const,
  ([nextRev, nextPid], [, prevPid]) => {
    if (nextRev === lastRestoredRevision) return;
    if (nextPid !== prevPid) {
      if (persistTimer !== undefined) {
        window.clearTimeout(persistTimer);
        persistTimer = undefined;
      }
      const nextCid = ensureIsolatedArrangerClipId();
      clipId.value = nextCid;
      store.activeArrangerClipId.value = nextCid;
      const incoming = projectDraft();
      if (incoming) {
        arrangerDrafts.set(currentDraftKey.value, incoming);
        onArrangerHistory(new CustomEvent('restore', { detail: currentDraftKey.value }));
        knownExternalStamp = clipSignatureStamp(store.project.value.clips[nextCid]);
        void nextTick(() => roll.value?.centerPitch());
      } else {
        hydrateFromExternalClip(nextCid, true);
      }
      return;
    }
    hydrateFromExternalClip(clipId.value, false);
  },
);

function restoreImportedProject() {
  if (persistTimer !== undefined) {
    window.clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  lastRestoredRevision = store.revision.value;
  const id = ensureIsolatedArrangerClipId();
  clipId.value = id;
  store.activeArrangerClipId.value = id;
  arrangerDrafts.delete(currentDraftKey.value);
  const draft = projectDraft();
  if (draft) {
    arrangerDrafts.set(currentDraftKey.value, draft);
    onArrangerHistory(new CustomEvent('restore', { detail: currentDraftKey.value }));
    knownExternalStamp = clipSignatureStamp(store.project.value.clips[id]);
    void nextTick(() => roll.value?.centerPitch());
  } else {
    const nonEmptyClip = store.project.value.clips[id]?.syllable_order.length
      ? store.project.value.clips[id]
      : Object.values(store.project.value.clips).find((c) => c.syllable_order.length > 0) ?? store.project.value.clips[id];
    const targetId = nonEmptyClip?.id ?? id;
    clipId.value = targetId;
    store.activeArrangerClipId.value = targetId;
    const main = buildVoicePartFromSource(nonEmptyClip, initialTonic, initialBpm, initialNotation);
    parts.value = [main];
    activeId.value = main.id;
    hydrateFromExternalClip(targetId, true);
  }
}

function onExternalArrangerCompiled(event: Event) {
  const detail = (event as CustomEvent<{ clipId?: string; autoAudition?: boolean }>).detail;
  const targetClipId = detail?.clipId && store.project.value.clips[detail.clipId] ? detail.clipId : clipId.value;
  if (targetClipId !== clipId.value) {
    clipId.value = targetClipId;
    store.activeArrangerClipId.value = targetClipId;
  }
  hydrateFromExternalClip(targetClipId, true);
  if (detail?.autoAudition) {
    void nextTick(() => {
      if (alive) void renderVoice('audition');
    });
  }
}

function onWindowPointerDown(e: PointerEvent) {
  const targetEl = e.target;
  if (!(targetEl instanceof Element)) return;
  if (voicePopupAnchor.value && !voicePopup.value?.contains(targetEl) && !targetEl.closest('.roll-note')) {
    voicePopupAnchor.value = undefined;
  }
  if (
    phonationPopupAnchor.value
    && !phonationPopup.value?.contains(targetEl)
    && !targetEl.closest('.sung-word-span')
    && !targetEl.closest('.editable-phone')
  ) {
    phonationPopupAnchor.value = undefined;
  }
  if (
    dictMenuOpen.value
    && !dictPopoverRef.value?.contains(targetEl)
    && !dictTriggerRef.value?.contains(targetEl)
    && !targetEl.closest('.vc-sel-menu')
  ) {
    dictMenuOpen.value = false;
  }
  if (
    rollMoreOpen.value
    && !rollMorePopoverRef.value?.contains(targetEl)
    && !rollMoreTriggerRef.value?.contains(targetEl)
    && !equalizePopoverRef.value?.contains(targetEl)
    && !checkedCodaPopoverRef.value?.contains(targetEl)
    && !consLeadPopoverRef.value?.contains(targetEl)
    && !targetEl.closest('.vc-sel-menu')
  ) {
    rollMoreOpen.value = false;
  }
  if (
    equalizeMenuOpen.value
    && !equalizePopoverRef.value?.contains(targetEl)
    && !equalizeAnchorEl.value?.contains(targetEl)
    && !equalizeTriggerRef.value?.contains(targetEl)
  ) {
    equalizeMenuOpen.value = false;
  }
  if (
    checkedCodaMenuOpen.value
    && !checkedCodaPopoverRef.value?.contains(targetEl)
    && !checkedCodaAnchorEl.value?.contains(targetEl)
    && !checkedCodaTriggerRef.value?.contains(targetEl)
    && !targetEl.closest('.vc-sel-menu')
  ) {
    checkedCodaMenuOpen.value = false;
  }
  if (
    consLeadMenuOpen.value
    && !consLeadPopoverRef.value?.contains(targetEl)
    && !consLeadAnchorEl.value?.contains(targetEl)
    && !consLeadTriggerRef.value?.contains(targetEl)
  ) {
    consLeadMenuOpen.value = false;
  }
}

function toggleSpaceTransport() {
  if (mixState.value || instrumentPlaying.value || voicePlaybackSource.value || store.isPlaying.value) {
    stopMixPreview();
    stopInstrumentPreview();
    stopVoicePreview();
    return;
  }
  if (selectedRange.value) {
    if (!rangeHasEnabledTracks.value) {
      store.pushToast(t('studio.arranger.toastRangeNoPlayable'), 'warning');
      return;
    }
    if (rangeHasEnabledVocals.value || parts.value.filter(includedInMix).length > 1) {
      void previewSelectionMix('all');
    } else if (rangeNotes.value.length > 0) {
      void previewInstrument(true);
    } else {
      store.pushToast(t('studio.arranger.toastRangeNoPlayable'), 'warning');
    }
    return;
  }
  if (parts.value.filter(includedInMix).length > 1) {
    void previewMix();
  } else if (vocalRows.value.length > 0) {
    void renderVoice('audition', activeEffectiveSourceKind.value);
  } else if (timing.value.notes.length > 0) {
    void previewInstrument(false);
  }
}

function onArrangerKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (missingModalOpen.value) {
      missingModalOpen.value = false;
      event.preventDefault();
      return;
    }
    if (phonationPopupAnchor.value) {
      closePhonationPopup();
      event.preventDefault();
      return;
    }
    if (voicePopupAnchor.value) {
      closeVoicePopup();
      event.preventDefault();
      return;
    }
    if (dictMenuOpen.value) {
      dictMenuOpen.value = false;
      event.preventDefault();
      return;
    }
    if (equalizeMenuOpen.value) {
      equalizeMenuOpen.value = false;
      event.preventDefault();
      return;
    }
    if (checkedCodaMenuOpen.value) {
      checkedCodaMenuOpen.value = false;
      event.preventDefault();
      return;
    }
    if (consLeadMenuOpen.value) {
      consLeadMenuOpen.value = false;
      event.preventDefault();
      return;
    }
    if (rollMoreOpen.value) {
      rollMoreOpen.value = false;
      event.preventDefault();
      return;
    }
    if (pendingSinging.value) {
      pendingSinging.value = undefined;
      event.preventDefault();
      return;
    }
    if (batchFillOpen.value) {
      batchFillOpen.value = false;
      event.preventDefault();
      return;
    }
    if (pendingMidi.value) {
      pendingMidi.value = undefined;
      event.preventDefault();
      return;
    }
    if (selectedRange.value) {
      clearRange();
      event.preventDefault();
      return;
    }
    if (pencil.value || lyricPencil.value || rangeLyrics.value || pitchTool.value !== 'notes') {
      pencil.value = false;
      lyricPencil.value = false;
      rangeLyrics.value = false;
      pitchTool.value = 'notes';
      event.preventDefault();
      return;
    }
  }
  if (event.code !== 'Space' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (store.activeOverlay.value !== 'none' || store.exportModalWorkspace.value || store.referencesModalOpen.value
    || store.styleLabOpen.value || dictMenuOpen.value || equalizeMenuOpen.value || checkedCodaMenuOpen.value || consLeadMenuOpen.value || pendingMidi.value || pendingSinging.value || batchFillOpen.value || missingModalOpen.value) {
    return;
  }
  const focus = event.target;
  if (focus instanceof HTMLElement && focus !== document.body && focus !== document.documentElement) {
    if (!arrangerPanel.value?.contains(focus) || focus.isContentEditable || focus.closest('textarea,select,[role="dialog"]')) return;
    if (focus instanceof HTMLInputElement && focus.type !== 'range') return;
    const control = focus.closest('button,summary,a[href],[role="button"],[role="option"],[role="menuitem"]');
    if (control && !control.hasAttribute('data-arranger-syllable-target')) return;
  }
  if (event.shiftKey) {
    if (!canPreviewSyllable.value) return;
    event.preventDefault();
    if (!event.repeat) void renderVoice('syllable');
    return;
  }
  if (!parts.value.length) return;
  event.preventDefault();
  if (!event.repeat) toggleSpaceTransport();
}

async function handleArrangerTourAction(e: Event) {
  const detail = (e as CustomEvent<{ actionId?: string; done?: (ok?: boolean) => void }>).detail;
  if (detail?.actionId === 'arranger-load-demo') {
    try {
      lyricsOpen.value = true;
      await loadExample(DEFAULT_ARRANGER_EXAMPLE.id);
      detail.done?.(true);
    } catch {
      detail.done?.(false);
    }
    return;
  }
  if (detail?.actionId === 'arranger-try-lyric-draw') {
    try {
      lyricsOpen.value = true;
      if (!hasUnboundLyrics.value || !nextLyric.value) {
        const canReuseEmptyVocal =
          parts.value.length > 0
          && isVocalTrack.value
          && !active.value.locked
          && !active.value.rows.length
          && !active.value.events.length
          && !active.value.lyrics.trim();
        if (!canReuseEmptyVocal) {
          addVocalPart();
        }
        if (!active.value.lyrics.trim()) {
          active.value.lyrics = t('studio.arranger.tourDemoLyrics');
        }
        await applyLyrics();
        await nextTick();
      }
      if (!active.value.locked && nextLyric.value) {
        rangeLyrics.value = false;
        pencil.value = false;
        pitchTool.value = 'notes';
        lyricPencil.value = true;
      }
      await nextTick();
      detail.done?.(true);
    } catch {
      detail.done?.(false);
    }
  }
}

onMounted(() => {
  mirrorPrimaryPartToProjectClip();
  window.addEventListener('vocalcut:project-imported', restoreImportedProject);
  window.addEventListener('vocalcut:arranger-compiled', onExternalArrangerCompiled);
  window.addEventListener('vocalcut:arranger-history', onArrangerHistory);
  window.addEventListener('vocalcut:tour-action', handleArrangerTourAction);
  window.addEventListener('pointerdown', onWindowPointerDown, true);
  window.addEventListener('keydown', onArrangerKeyDown);
  window.addEventListener('beforeunload', onArrangerBeforeUnload);
  const toolbarEl = rollToolbarRef.value;
  if (toolbarEl && typeof ResizeObserver !== 'undefined') {
    rollToolbarWidth.value = toolbarEl.clientWidth || 1200;
    rollToolbarObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) rollToolbarWidth.value = width;
    });
    rollToolbarObserver.observe(toolbarEl);
  }
});

function selectPart(part: VoiceDraft, opts?: { stopPlayback?: boolean }) {
  if (activeId.value === part.id) return;
  const shouldStop = Boolean(opts?.stopPlayback);
  const playingNow = Boolean(
    mixState.value || instrumentPlaying.value || voicePlaybackSource.value || store.isPlaying.value,
  );
  if (shouldStop) {
    stopInstrumentPreview();
    stopVoicePreview();
  }
  const preserveRange = !shouldStop && Boolean(
    (mixState.value && mixRangeActive.value) || (instrumentPlaying.value && playingInstrumentRange),
  );
  pencil.value = false;
  lyricPencil.value = false;
  rangeLyrics.value = false;
  voicePopupAnchor.value = undefined;
  phonationPopupAnchor.value = undefined;
  scoreDraft.value = null;
  pronunciationRequest++;
  busyLyrics.value = false;
  activeId.value = part.id;
  activeRowId.value = part.rows[0]?.id ?? null;
  activeNoteIndex.value = 0;
  if (shouldStop || !playingNow) {
    cursorSmp.value = 0;
  }
  if (!preserveRange) {
    selectedRange.value = undefined;
  }
  const cachedReady = voiceJobs.get(voiceRenderKey(part))?.ready;
  renderedVoice.value = cachedReady && cachedReady.signature === renderSignature(part) ? cachedReady : undefined;
  pitchTool.value = 'notes';
  if (inferTrackKind(part) === 'vocal' || part.rows.length > 0) {
    lyricsOpen.value = true;
  }
  const focusSmp = !shouldStop ? playheadSmp.value : null;
  void nextTick(() => {
    const focusMidi = focusSmp !== null
      ? (
        timing.value.notes.find((n) => n.startSmp <= focusSmp && focusSmp < n.endSmp)?.midi
        ?? timing.value.notes.find((n) => n.startSmp >= focusSmp)?.midi
      )
      : undefined;
    roll.value?.centerPitch(focusMidi);
  });
}

const referencePart = computed(() => parts.value.find((p) => p.id === referencePartId.value && p !== active.value));
const trackTimelines = computed(() => new Map(parts.value.map((part) => [part.id, part === active.value ? timing.value : timingForPart(part)])));
const referenceTimeline = computed(() => (referencePart.value ? trackTimelines.value.get(referencePart.value.id) : undefined));
const hasSoloTrack = computed(() => parts.value.some((p) => p.solo));

const trackRows = computed(() => parts.value.map((part, index) => {
  const timeline = trackTimelines.value.get(part.id)!;
  const source = part.midiSource;
  const program = part.midiProgram ?? source?.program ?? instrumentPrograms[part.interludeInstrument ?? 'piano'];
  const timbre = instrumentOptions.value.find((option) => option.value === (part.interludeInstrument ?? instrument.value))?.label ?? t('studio.instrument.piano');
  const isPureVocal = inferTrackKind(part) === 'vocal' && !part.instrumentRegions?.length;
  const sung = isPureVocal || (timeline.notes.length
    ? timeline.notes.some((note) => !note.instrumental)
    : inferTrackKind(part) === 'vocal');
  const instrumental = !isPureVocal && timeline.notes.some((note) => note.instrumental);
  const channel = source ? t('studio.arranger.channelNum', { ch: source.channel }) : t('studio.arranger.channelAuto');
  const gm = `${gmProgramNames[program]} #${program + 1}`;
  const type = sung ? (instrumental ? t('studio.arranger.typeVocalAndInst', { timbre }) : t('studio.arranger.typeVocal')) : source?.channel === 10 ? t('studio.arranger.typeDrum') : timbre;
  const midiInfo = `MIDI ${channel} · GM ${gm}`;
  const duration = timeline.notes.length ? `${(Math.max(0, timeline.endSmp - leadingSmp) / SAMPLE_RATE_HZ).toFixed(1)}s` : '';
  return { part, label: part.midiTrackName || part.name, type, midiInfo, count: timeline.notes.length, duration, color: trackColor(index) };
}));

const activeColor = computed(() => trackColor(Math.max(0, parts.value.findIndex((p) => p.id === activeId.value))));

const ghostNotes = computed(() => parts.value.flatMap((part, index) => {
  if (part === active.value || part.hidden || ((!allTracks.value || rangeLyrics.value) && part !== referencePart.value)) return [];
  return trackTimelines.value.get(part.id)!.notes.map((n) => ({ ...n, overlayTrack: part.id, overlayColor: trackColor(index) }));
}));

const referenceOptions = computed(() => [
  { value: '', label: t('studio.arranger.refNone') },
  ...parts.value.filter((p) => p !== active.value).map((p) => ({ value: p.id, label: p.midiTrackName || p.name })),
]);
const divisionOptions = computed(() => [4, 8, 12, 16, 24, 32, 48, 64, 128, 0].map((value) => ({
  value,
  label: value === 0
    ? t('studio.arranger.snapFree')
    : value === 12
      ? t('studio.arranger.snapTriplet8')
      : value === 24
        ? t('studio.arranger.snapTriplet16')
        : value === 48
          ? t('studio.arranger.snapTriplet32')
          : `1/${value}`,
})));
const visibleEndSmp = computed(() => ghostNotes.value.reduce((end, n) => Math.max(end, n.endSmp), timing.value.endSmp));
const referenceBeats = computed(() => referencePart.value?.beatMap);
const sharedBeatSource = computed(() => {
  if (active.value.beatMap?.length) return active.value;
  if (referencePart.value?.beatMap?.length) return referencePart.value;
  return parts.value.find((p) => p !== active.value && p.beatMap?.length);
});
const pencilBeatMap = computed(() => sharedBeatSource.value?.beatMap);
const activeMeters = computed(() => {
  if (active.value.beatMap?.length || active.value.events.length) return active.value.meters;
  return sharedBeatSource.value?.meters ?? active.value.meters;
});
const fitTranspose = ref(0);

const unboundLyrics = computed(() => active.value.rows.filter((r) => !r.instrumental && !active.value.events.some((n) => n.lyricId === r.id)));
const nextLyric = computed(() => unboundLyrics.value[0]);
const hasUnboundLyrics = computed(() => !isLyricsDirty.value && unboundLyrics.value.length > 0);
const isTotallyEmpty = computed(() => parts.value.every(isEmptyPart));

const midiInput = ref<HTMLInputElement>();
const projectInput = ref<HTMLInputElement>();
const pendingMidi = shallowRef<ReturnType<typeof readMidiParts>>();
const importIndexes = ref<number[]>([]);

/* Dedicated SVP / VSQX Import Confirmation Modal (strictly separated from MIDI import) */
const pendingSinging = shallowRef<{ file: File; summary: SingingProjectSummary }>();
const singingImportIndexes = ref<number[]>([]);
const singingPrimaryLang = ref<LyricsLanguage>('zh');
const singingSecondaryLang = ref<LyricsLanguage | ''>('');
const singingRenderBreath = ref(true);
const singingImporting = ref(false);

const primaryLangOptions = LYRICS_LANGUAGE_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
const primaryLangShortOptions = LYRICS_LANGUAGE_OPTIONS.map((o) => ({ value: o.id, label: o.shortLabel }));

const singingSecondaryLangOptions = computed(() => [
  { value: '', label: t('studio.arranger.langNoneSingle') },
  ...LYRICS_LANGUAGE_OPTIONS
    .filter((o) => o.id !== singingPrimaryLang.value)
    .map((o) => ({ value: o.id, label: o.label })),
]);

const activeSecondaryLangOptions = computed(() => [
  { value: '', label: t('studio.arranger.langNone') },
  ...LYRICS_LANGUAGE_OPTIONS
    .filter((o) => o.id !== (active.value.primaryLang ?? 'zh'))
    .map((o) => ({ value: o.id, label: o.shortLabel })),
]);

function setTrackPrimaryLang(value: string) {
  const next = value as LyricsLanguage;
  if (!LYRICS_LANGUAGE_OPTIONS.some((o) => o.id === next)) return;
  const currentPrimary = active.value.primaryLang ?? 'zh';
  const currentDict = activeDictionaryId.value;
  const nextDict = dictionaryIdForTrackLanguage(next, currentDict);
  if (next === currentPrimary && nextDict === currentDict) return;
  const nextSecondary = active.value.secondaryLang === next ? '' : (active.value.secondaryLang ?? '');
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdSwitchLang1'), {
    prevStandard: currentDict,
    nextStandard: nextDict,
    targetParts: [active.value],
    languageChanged: true,
    nextPrimaryLang: next,
    nextSecondaryLang: nextSecondary,
    onCommit: () => {
      for (const p of parts.value) {
        if (p !== active.value && p.dictionaryId === undefined && p.rows.some((r) => !r.instrumental)) {
          p.dictionaryId = currentDict;
        }
      }
      active.value.primaryLang = next;
      active.value.secondaryLang = nextSecondary;
      active.value.dictionaryId = nextDict;
      standard.value = nextDict;
    },
  });
}

function setTrackSecondaryLang(value: string) {
  const next = (value === '' ? '' : value) as LyricsLanguage | '';
  if (next === (active.value.secondaryLang ?? '')) return;
  if (next && next === (active.value.primaryLang ?? 'zh')) return;
  const currentDict = activeDictionaryId.value;
  void refreshVocalPartsForDictionary(t('studio.arranger.cmdSwitchLang2'), {
    prevStandard: currentDict,
    nextStandard: currentDict,
    targetParts: [active.value],
    languageChanged: true,
    nextPrimaryLang: active.value.primaryLang ?? 'zh',
    nextSecondaryLang: next,
    onCommit: () => {
      active.value.secondaryLang = next;
    },
  });
}

function setTrackRenderBreath(enabled: boolean) {
  editArranger(t('studio.arranger.cmdToggleBreath'), () => {
    active.value.renderBreath = enabled;
    mirrorPrimaryPartToProjectClip();
  });
}

/* SV-style Batch Fill Lyrics Modal */
const batchFillOpen = ref(false);
const batchFillText = ref('');
const batchFillStartIndex = ref(0);
const batchFillPrimaryLang = ref<LyricsLanguage>('zh');
const batchFillSecondaryLang = ref<LyricsLanguage | ''>('');
const batchFillPreview = ref<BatchLyricSlot[]>([]);
const batchFillBusy = ref(false);
let batchFillPreviewSeq = 0;

const batchFillSecondaryLangOptions = computed(() => [
  { value: '', label: t('studio.arranger.langNoneSingle') },
  ...LYRICS_LANGUAGE_OPTIONS
    .filter((o) => o.id !== batchFillPrimaryLang.value)
    .map((o) => ({ value: o.id, label: o.shortLabel })),
]);

const batchFillOrderedEvents = computed(() =>
  [...active.value.events].sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi),
);

const batchFillStartOptions = computed(() =>
  batchFillOrderedEvents.value.map((ev, idx) => {
    const row = ev.lyricId ? active.value.rows.find((r) => r.id === ev.lyricId) : undefined;
    const tag = row?.char ? `「${row.char}」` : t('studio.arranger.unfilledLyric');
    return { value: String(idx), label: `#${idx + 1} · ${jianpuKeyLabel(ev.midi, tonic.value, notation.value)} ${tag}` };
  }),
);

async function refreshBatchFillPreview() {
  const seq = ++batchFillPreviewSeq;
  if (!batchFillText.value.trim()) {
    batchFillPreview.value = [];
    batchFillBusy.value = false;
    return;
  }
  batchFillBusy.value = true;
  try {
    const batchDictId = dictionaryIdForTrackLanguage(batchFillPrimaryLang.value, activeDictionaryId.value);
    const slots = await parseBatchLyricsSlots(
      batchFillText.value,
      batchDictId,
      voice.value?.speaker ?? 'JD2',
      {
        primaryLang: batchFillPrimaryLang.value,
        secondaryLang: batchFillSecondaryLang.value,
        singing: true,
      },
    );
    if (seq === batchFillPreviewSeq) batchFillPreview.value = slots;
  } catch {
    if (seq === batchFillPreviewSeq) batchFillPreview.value = [];
  } finally {
    if (seq === batchFillPreviewSeq) batchFillBusy.value = false;
  }
}

watch([batchFillText, batchFillPrimaryLang, batchFillSecondaryLang, batchFillOpen, activeDictionaryId, dictionaryPrefs], () => {
  if (batchFillOpen.value) void refreshBatchFillPreview();
}, { deep: true });

function openBatchFill() {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const ordered = batchFillOrderedEvents.value;
  if (!ordered.length) {
    store.pushToast(t('studio.arranger.toastNeedNotesForBatchFill'), 'info');
    return;
  }
  const selIdx = selectedEvent.value ? ordered.findIndex((e) => e.id === selectedEvent.value) : 0;
  batchFillStartIndex.value = selIdx >= 0 ? selIdx : 0;
  batchFillPrimaryLang.value = active.value.primaryLang ?? 'zh';
  batchFillSecondaryLang.value = active.value.secondaryLang ?? '';
  const fallbackMidiLyrics = active.value.midiLyrics?.filter((l) => l.text.trim() !== '-').map((l) => l.text).join('') ?? '';
  batchFillText.value = active.value.lyrics.trim() || fallbackMidiLyrics;
  batchFillOpen.value = true;
  closeVoicePopup();
}

async function confirmBatchFill() {
  if (active.value.locked || !batchFillText.value.trim()) return;
  const batchDictId = dictionaryIdForTrackLanguage(batchFillPrimaryLang.value, activeDictionaryId.value);
  const slots = await parseBatchLyricsSlots(
    batchFillText.value,
    batchDictId,
    voice.value?.speaker ?? 'JD2',
    {
      primaryLang: batchFillPrimaryLang.value,
      secondaryLang: batchFillSecondaryLang.value,
      singing: true,
    },
  );
  if (!slots.length) {
    store.pushToast(t('studio.arranger.toastNoParsedSyllables'), 'warning');
    return;
  }
  const part = active.value;
  const applied = applyBatchLyricsToEvents(part.events, part.rows, batchFillStartIndex.value, slots);
  editArranger(t('studio.arranger.cmdBatchFill'), () => {
    part.primaryLang = batchFillPrimaryLang.value;
    part.secondaryLang = batchFillSecondaryLang.value === batchFillPrimaryLang.value ? '' : batchFillSecondaryLang.value;
    part.dictionaryId = batchDictId;
    part.events = applied.events;
    part.rows = applied.rows;
    part.lyrics = applied.lyrics;
    part.appliedLyrics = applied.lyrics;
    part.appliedDictionaryKey = buildPartDictionaryKey(part, batchDictId);
    part.trackKind = 'vocal';
    const fmt = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
    part.scoreEditor = fmt.full;
    part.appliedScoreEditor = fmt.full;
    scoreDraft.value = null;
    stopInstrumentPreview();
    mirrorPrimaryPartToProjectClip();
  });
  batchFillOpen.value = false;
  const trimNote = applied.trimmedOverlapCount > 0
    ? t('studio.arranger.batchFillTrimSuffix', { count: applied.trimmedOverlapCount })
    : '';
  if (applied.remainingOverlapCount > 0) {
    store.pushToast(
      t('studio.arranger.toastBatchFillWithOverlap', {
        start: batchFillStartIndex.value + 1,
        applied: applied.appliedCount,
        trim: trimNote,
        overlap: applied.remainingOverlapCount,
      }),
      'warning',
      4200,
    );
  } else {
    store.pushToast(
      t('studio.arranger.toastBatchFillDone', {
        start: batchFillStartIndex.value + 1,
        applied: applied.appliedCount,
        trim: trimNote,
      }),
      'success',
      applied.trimmedOverlapCount > 0 ? 3200 : 2400,
    );
  }
}

/** Double-click inline edit of a single note block's lyric (`text`, `-` melisma, `br`, `cl`, `[IPA]`, or empty to unbind). */
async function onEditNoteLyric(eventId: string, rawText: string) {
  const part = active.value;
  if (part.locked) return;
  const ordered = [...part.events].sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
  const idx = ordered.findIndex((e) => e.id === eventId);
  if (idx < 0) return;
  const text = rawText.trim();
  const targetBeforeEdit = ordered[idx];

  if (text && !targetBeforeEdit.lyricId) {
    const vocalOverlap = part.events.some(
      (e) => e.id !== eventId && Boolean(e.lyricId) && targetBeforeEdit.startSmp < e.endSmp && e.startSmp < targetBeforeEdit.endSmp,
    );
    if (vocalOverlap) {
      store.pushToast(t('studio.arranger.toastNoteOverlapVocal'), 'warning');
      return;
    }
  }

  const rebuildFromEvents = (nextEvents: EventNote[], extraRows: LyricRow[] = []) => {
    const rowMap = new Map<string, LyricRow>([
      ...part.rows.map((r) => [r.id, r] as const),
      ...extraRows.map((r) => [r.id, r] as const),
    ]);
    const workingEvents = nextEvents.map((ev) => ({ ...ev }));
    const orderedRows: LyricRow[] = [];
    const seen = new Set<string>();
    let lastSeenLyricId: string | undefined;
    const chronoEvents = [...workingEvents].sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
    for (const ev of chronoEvents) {
      if (!ev.lyricId) continue;
      const row = rowMap.get(ev.lyricId);
      if (!row || row.instrumental) continue;
      if (ev.lyricId === lastSeenLyricId) continue;
      if (seen.has(ev.lyricId)) {
        const splitRow: LyricRow = {
          ...row,
          id: crypto.randomUUID(),
          choices: [...row.choices],
          marks: row.marks ? [...row.marks] : undefined,
        };
        rowMap.set(splitRow.id, splitRow);
        ev.lyricId = splitRow.id;
        orderedRows.push(splitRow);
        seen.add(splitRow.id);
        lastSeenLyricId = splitRow.id;
        continue;
      }
      orderedRows.push(row);
      seen.add(ev.lyricId);
      lastSeenLyricId = ev.lyricId;
    }
    part.events = workingEvents;
    part.rows = orderedRows;
    const lyrics = buildLyricsTextFromRows(orderedRows);
    part.lyrics = lyrics;
    part.appliedLyrics = lyrics;
    if (orderedRows.length) part.trackKind = 'vocal';
    const fmt = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
    part.scoreEditor = fmt.full;
    part.appliedScoreEditor = fmt.full;
    scoreDraft.value = null;
    stopInstrumentPreview();
    mirrorPrimaryPartToProjectClip();
  };

  if (!text) {
    editArranger(t('studio.arranger.cmdClearNoteLyric'), () => {
      const nextEvents = part.events.map((e) => (e.id === eventId ? { ...e, lyricId: undefined, sourceLyric: undefined, sourcePhones: undefined } : e));
      rebuildFromEvents(nextEvents);
    });
    return;
  }

  if (text === '-' || text === '—' || text === '－') {
    let prevRowId: string | undefined;
    for (let k = idx - 1; k >= 0; k--) {
      if (ordered[k].lyricId) {
        prevRowId = ordered[k].lyricId;
        break;
      }
    }
    if (!prevRowId) {
      store.pushToast(t('studio.arranger.toastNoPrevLyric'), 'warning');
      return;
    }
    editArranger(t('studio.arranger.cmdSetMelisma'), () => {
      const nextEvents = part.events.map((e) => (e.id === eventId ? { ...e, lyricId: prevRowId, sourceLyric: '-', sourcePhones: undefined } : e));
      rebuildFromEvents(nextEvents);
    });
    return;
  }

  const readings = await analyzeLyrics(text, effectivePartDictionaryId(part), voice.value?.speaker ?? 'JD2', true, {
    primaryLang: part.primaryLang,
    secondaryLang: part.secondaryLang,
    singing: true,
    bpm: bpm.value,
  });
  if (!alive || active.value !== part) return;
  const targetEvent = part.events.find((e) => e.id === eventId);
  if (!targetEvent) return;

  const combinedIpa = readings.map((r) => r.ipa).filter(Boolean).join('');
  const primary = readings[0];
  const sharedByOthers = targetEvent.lyricId
    ? part.events.some((e) => e.id !== eventId && e.lyricId === targetEvent.lyricId)
    : false;
  const existingRow = targetEvent.lyricId ? part.rows.find((r) => r.id === targetEvent.lyricId) : undefined;

  editArranger(t('studio.arranger.cmdInlineEditLyric'), () => {
    if (existingRow && !sharedByOthers) {
      const updatedRow: LyricRow = {
        ...existingRow,
        char: readings.length > 1 ? text : (primary?.char ?? text),
        ipa: combinedIpa || primary?.ipa || '',
        choices: primary?.choices?.length ? [...new Set([combinedIpa || primary.ipa, ...primary.choices])] : (combinedIpa ? [combinedIpa] : []),
        language: primary?.language ?? part.primaryLang ?? 'zh',
        breath: primary?.breath,
        clClosure: primary?.clClosure,
        phoneBoundaries: undefined,
        predictedPhoneMs: readings.length === 1 ? primary?.predictedPhoneMs : undefined,
      };
      const nextEvents = part.events.map((e) => (e.id === eventId ? { ...e, sourceLyric: updatedRow.char, sourcePhones: undefined } : e));
      rebuildFromEvents(nextEvents, [updatedRow]);
      activeRowId.value = updatedRow.id;
    } else {
      const freshRow: LyricRow = {
        id: crypto.randomUUID(),
        char: readings.length > 1 ? text : (primary?.char ?? text),
        ipa: combinedIpa || primary?.ipa || '',
        choices: primary?.choices?.length ? [...new Set([combinedIpa || primary.ipa, ...primary.choices])] : (combinedIpa ? [combinedIpa] : []),
        tone: primary?.tone,
        preferredSmp: primary?.preferredSmp,
        predictedPhoneMs: readings.length === 1 ? primary?.predictedPhoneMs : undefined,
        score: '',
        restBefore: 0,
        language: primary?.language ?? part.primaryLang ?? 'zh',
        breath: primary?.breath,
        clClosure: primary?.clClosure,
      };
      const nextEvents = part.events.map((e) => (e.id === eventId ? { ...e, lyricId: freshRow.id, sourceLyric: freshRow.char, sourcePhones: undefined } : e));
      rebuildFromEvents(nextEvents, [freshRow]);
      activeRowId.value = freshRow.id;
    }
  });
}

/** Double-click inline edit of a single phoneme span directly on the piano roll phoneme tier. */
function onEditPhoneIpa(rowId: string, phoneIndex: number, rawIpa: string) {
  const part = active.value;
  if (part.locked) return;
  const row = part.rows.find((r) => r.id === rowId);
  if (!row) return;
  const cleanNew = rawIpa.trim().replace(/^\[|\]$/gu, '');
  const toneMatch = /[˥˦˧˨˩¹²³⁴⁵]+$/u.exec(row.ipa.trim());
  const trailingTone = toneMatch?.[0] ?? '';
  const body = trailingTone ? row.ipa.trim().slice(0, -trailingTone.length) : row.ipa.trim();
  const phones = splitIpaToPhonemes(body);
  if (phoneIndex < 0 || phoneIndex >= phones.length) return;

  const nextPhones = [...phones];
  if (!cleanNew) {
    if (nextPhones.length <= 1) {
      store.pushToast(t('studio.arranger.toastMinOnePhone'), 'warning');
      return;
    }
    nextPhones.splice(phoneIndex, 1);
  } else {
    nextPhones[phoneIndex] = cleanNew;
  }
  const nextIpa = nextPhones.join('') + trailingTone;
  if (nextIpa === row.ipa) return;

  editArranger(t('studio.arranger.cmdInlineEditPhone'), () => {
    row.ipa = nextIpa;
    row.choices = [nextIpa, ...row.choices.filter((c) => c !== nextIpa)];
    row.experimentSourceIpa = undefined;
    row.mutedSilence = undefined;
    row.leadingSilenceMs = undefined;
    if (splitIpaToPhonemes(nextIpa).length !== phones.length) {
      row.phoneBoundaries = undefined;
    }
    activeRowId.value = rowId;
    mirrorPrimaryPartToProjectClip();
  });
}

const selectedEvent = computed(() => timing.value.notes.find((n) => n.rowId === activeRowId.value && n.noteIndex === activeNoteIndex.value)?.eventId);
const inspectedNote = computed(() => active.value.events.find((n) => n.id === selectedEvent.value));
const inspectedNoteInstrument = computed<Instrument>(() => {
  const n = inspectedNote.value;
  if (!n) return trackInstrument.value;
  const region = instrumentRegions.value?.find((r) => n.startSmp >= r.startSmp && n.startSmp < r.endSmp);
  return region?.instrument ?? trackInstrument.value;
});
const canToggleTremolo = computed(() => Boolean(
  inspectedNote.value
  && !inspectedNote.value.lyricId
  && supportsTremolo(inspectedNoteInstrument.value),
));

function setVelocity(value: number) {
  const n = inspectedNote.value;
  const rounded = Math.round(value);
  if (!n || active.value.locked || rounded < 1 || rounded > 127 || n.velocity === rounded) return;
  editArranger(t('studio.arranger.cmdSetVelocity'), () => {
    n.velocity = rounded;
    mirrorPrimaryPartToProjectClip();
  });
}

function setNoteTremolo(enabled: boolean) {
  const n = inspectedNote.value;
  if (!n || active.value.locked || !canToggleTremolo.value) return;
  const next = enabled ? true : undefined;
  if (Boolean(n.tremolo) === Boolean(next)) return;
  editArranger(enabled ? t('studio.arranger.cmdEnableTremolo') : t('studio.arranger.cmdDisableTremolo'), () => {
    n.tremolo = next;
    mirrorPrimaryPartToProjectClip();
  });
  void ringKey(n.midi, Boolean(next), inspectedNoteInstrument.value);
}

function toggleLyricPencil() {
  if (active.value.locked || !nextLyric.value) return;
  rangeLyrics.value = false;
  lyricPencil.value = !lyricPencil.value;
  pencil.value = false;
  pitchTool.value = 'notes';
}

const fitSource = computed(() => referencePart.value ?? (active.value.events.some((n) => !n.lyricId) ? active.value : undefined));

function fitReferenceMelody() {
  const source = fitSource.value;
  if (!source || active.value.locked || !hasUnboundLyrics.value || active.value.events.some((n) => n.lyricId)) return;
  try {
    const sourceNotes = timingForPart(source).notes;
    const melody = sourceNotes.map((n) => ({
      id: n.eventId ?? crypto.randomUUID(),
      midi: n.midi,
      startSmp: n.startSmp,
      endSmp: n.endSmp,
      velocity: n.velocity ?? 86,
    }));
    const lyrics = source.midiLyrics?.map((l) => ({ ...l, sample: l.sample + leadingSmp }))
      ?? sourceNotes.filter((n) => !n.instrumental && !n.noteIndex).map((n) => ({ sample: n.startSmp, text: n.char }));
    const notes = fitMelody(active.value.rows, melody, lyrics).map((n) => ({
      ...n,
      midi: n.midi + (source === active.value ? 0 : fitTranspose.value),
    }));
    const remaining = source === active.value ? [] : active.value.events;
    if (!acceptNotes(notes, remaining, true)) return;
    editArranger(t('studio.arranger.cmdFitMelody'), () => {
      active.value.events = [...remaining, ...notes];
      active.value.beatMap = source.beatMap ? source.beatMap.map((b) => ({ ...b })) : undefined;
      active.value.meters = source.meters ? source.meters.map((m) => ({ ...m })) : undefined;
      scoreDraft.value = null;
      mirrorPrimaryPartToProjectClip();
    });
    lyricPencil.value = false;
    store.pushToast(t('studio.arranger.toastFitDone', { count: active.value.rows.length }), 'success');
  } catch (e) {
    store.pushToast(e instanceof Error ? e.message : t('studio.arranger.toastFitFailed'), 'warning');
  }
}

function newEventPart(name: string, kind: TrackKind = 'instrument'): VoiceDraft {
  return {
    id: crypto.randomUUID(),
    name,
    trackKind: kind,
    events: [],
    rows: [],
    lyrics: '',
    appliedLyrics: '',
    finalRest: 0,
    scoreEditor: '',
    appliedScoreEditor: '',
    beatsPerMeasure: 4,
    meters: [{ beat: 0, numerator: 4, denominator: 4 }],
    gain: 1,
    sourceKind: 'ipa-synth',
    interludeInstrument: instrument.value,
    primaryLang: 'zh',
    secondaryLang: '',
    renderBreath: true,
  };
}

function addInstrumentPart() {
  editArranger(t('studio.arranger.cmdNewInstTrack'), () => {
    let idx = 1;
    while (parts.value.some((p) => p.name === t('studio.arranger.defaultInstTrack', { n: idx }))) idx++;
    const inheritedBeatMap = pencilBeatMap.value?.map((b) => ({ ...b }));
    const inheritedMeters = activeMeters.value?.map((m) => ({ ...m }));
    const part: VoiceDraft = {
      ...newEventPart(t('studio.arranger.defaultInstTrack', { n: idx }), 'instrument'),
      ...(inheritedBeatMap?.length ? { beatMap: inheritedBeatMap } : {}),
      ...(inheritedMeters?.length ? { meters: inheritedMeters } : {}),
    };
    parts.value.push(part);
    selectPart(part);
    lyricsOpen.value = false;
    pencil.value = true;
  });
}

function addVocalPart() {
  editArranger(t('studio.arranger.cmdNewVocalTrack'), () => {
    let idx = 1;
    while (parts.value.some((p) => p.id === `part-${idx}` || p.name === t('studio.arranger.defaultVocalTrack', { n: idx }))) idx++;
    const inheritedBeatMap = pencilBeatMap.value?.map((b) => ({ ...b }));
    const inheritedMeters = activeMeters.value?.map((m) => ({ ...m }));
    const part: VoiceDraft = {
      ...newEventPart(t('studio.arranger.defaultVocalTrack', { n: idx }), 'vocal'),
      id: `part-${idx}`,
      ...(inheritedBeatMap?.length ? { beatMap: inheritedBeatMap } : {}),
      ...(inheritedMeters?.length ? { meters: inheritedMeters } : {}),
    };
    parts.value.push(part);
    selectPart(part);
    lyricsOpen.value = true;
    pencil.value = false;
    lyricPencil.value = false;
  });
  store.pushToast(t('studio.arranger.toastNewVocalGuide'), 'info', 3600);
  void nextTick(() => {
    const el = document.getElementById('arranger-lyrics');
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) el.focus();
  });
}

function duplicatePart(source: VoiceDraft) {
  let duplicated: VoiceDraft | null = null;
  editArranger(t('studio.arranger.cmdDuplicateTrack'), () => {
    const baseName = (source.midiTrackName || source.name || t('studio.arranger.copyTrackFallback')).replace(/\s*\((?:副本|Copy|コピー)(?:\s*\d+)?\)\s*$/u, '');
    const copyTag = t('studio.arranger.copyTag');
    let copyName = `${baseName} (${copyTag})`;
    let suffix = 2;
    while (parts.value.some((p) => (p.midiTrackName || p.name) === copyName)) {
      copyName = `${baseName} (${copyTag} ${suffix++})`;
    }
    const copy = cloneVoiceDraft(source);
    copy.id = crypto.randomUUID();
    copy.name = copyName;
    if (copy.midiTrackName) copy.midiTrackName = copyName;
    copy.solo = false;
    copy.locked = false;
    const insertAt = Math.max(0, parts.value.indexOf(source) + 1);
    parts.value.splice(insertAt, 0, copy);
    duplicated = copy;
    selectPart(copy);
    mirrorPrimaryPartToProjectClip();
  });
  if (duplicated) {
    store.pushToast(t('studio.arranger.toastDuplicatedTrack', { name: (duplicated as VoiceDraft).name }), 'success', 2200);
  }
}

let scoreImportRequest = 0;

async function openVcProjectFile(file: File): Promise<void> {
  const request = ++scoreImportRequest;
  try {
    const raw = await file.text();
    if (!alive || request !== scoreImportRequest) return;
    if (!/\.vcproj$/i.test(file.name)) {
      let parsed: { schema?: unknown } | null = null;
      try {
        parsed = JSON.parse(raw) as { schema?: unknown };
      } catch {
        parsed = null;
      }
      if (!parsed || parsed.schema !== 'vocalcut/project') {
        store.pushToast(t('studio.arranger.toastInvalidProjectFile'), 'warning');
        return;
      }
    }
    if (persistTimer !== undefined) {
      window.clearTimeout(persistTimer);
      persistTimer = undefined;
    }
    stopInstrumentPreview();
    stopVoicePreview(true);
    pendingMidi.value = undefined;
    pendingSinging.value = undefined;
    store.importProjectJson(raw);
  } catch (error) {
    if (alive && request === scoreImportRequest) {
      store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastOpenProjectFailed'), 'warning');
    }
  }
}

async function importProjectFile(input: HTMLInputElement) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  await openVcProjectFile(file);
}

async function importMidi(input: HTMLInputElement) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (/\.(vcproj|json)$/i.test(file.name)) {
    await openVcProjectFile(file);
    return;
  }
  const request = ++scoreImportRequest;
  const draftKey = currentDraftKey.value;
  const current = () => alive && request === scoreImportRequest && draftKey === currentDraftKey.value;
  pendingMidi.value = undefined;
  pendingSinging.value = undefined;
  try {
    // Strictly separate Synthesizer V (.svp) / VOCALOID (.vsqx) import from standard MIDI (.mid/.midi)
    if (/\.(vsqx|svp)$/i.test(file.name)) {
      const summary = await inspectSingingProject(file);
      if (!current()) return;
      pendingSinging.value = { file, summary };
      singingImportIndexes.value = summary.tracks.filter((t) => t.noteCount > 0).map((t) => t.index);
      singingPrimaryLang.value = summary.suggestedPrimaryLang;
      singingSecondaryLang.value = summary.suggestedSecondaryLang;
      singingRenderBreath.value = true;
      return;
    }
    const result = readMidiParts(new Uint8Array(await file.arrayBuffer()));
    if (!current()) return;
    pendingMidi.value = result;
    importIndexes.value = result.parts.map((_, i) => i);
  } catch (error) {
    if (current()) store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastImportScoreFailed'), 'warning');
  }
}

async function confirmSinging() {
  const pending = pendingSinging.value;
  if (!pending || !singingImportIndexes.value.length || singingImporting.value) return;
  singingImporting.value = true;
  try {
    const result = await readSingingProject(
      pending.file,
      standard.value,
      voice.value?.speaker ?? 'JD2',
      leadingSmp,
      {
        trackIndexes: singingImportIndexes.value,
        primaryLang: singingPrimaryLang.value,
        secondaryLang: singingSecondaryLang.value === singingPrimaryLang.value ? '' : singingSecondaryLang.value,
        renderBreath: singingRenderBreath.value,
      },
    );
    if (!alive) return;
    const formatLabel = result.format === 'svp' ? 'SVP' : 'VSQX';
    editArranger(t('studio.arranger.cmdImportSinging', { format: formatLabel }), () => {
      const noScoredNotes = parts.value.every((p) => p.events.length === 0);
      if (noScoredNotes && result.bpm >= BPM_LIMIT.min && result.bpm <= BPM_LIMIT.max) bpm.value = result.bpm;
      const imported = result.parts.map((p) => {
        const base: VoiceDraft = {
          ...newEventPart(p.name, 'vocal'),
          ...p,
          scoreSource: pending.file.name,
          trackKind: 'vocal',
          primaryLang: p.primaryLang,
          secondaryLang: p.secondaryLang,
          renderBreath: p.renderBreath,
        };
        const fmt = formatEventsAsNotation(base.events, base.rows, tonic.value, bpm.value, notation.value, leadingSmp, base.beatMap);
        base.scoreEditor = fmt.full;
        base.appliedScoreEditor = fmt.full;
        return base;
      });
      if (noScoredNotes && imported[0]?.beatMap?.length) {
        const sharedMap = imported[0].beatMap;
        const sharedMeters = imported[0].meters;
        for (const p of parts.value) {
          p.beatMap = sharedMap.map((b) => ({ ...b }));
          if (sharedMeters?.length) p.meters = sharedMeters.map((m) => ({ ...m }));
        }
      }
      parts.value.push(...imported);
      selectPart(imported.find((p) => p.events.length) ?? imported[0], { stopPlayback: true });
      lyricsOpen.value = true;
      allTracks.value = true;
      mirrorPrimaryPartToProjectClip();
    });
    const missing = result.parts.flatMap((p) => p.rows.filter((row) => !row.ipa)).length;
    const warnSuffix = result.warnings.length ? ` (${result.warnings[0]})` : '';
    store.pushToast(
      t('studio.arranger.toastImportedSinging', {
        count: result.parts.length,
        format: formatLabel,
        missing: missing ? t('studio.arranger.missingIpaSuffix', { count: missing }) : '',
        warn: warnSuffix,
      }),
      missing || result.warnings.length ? 'warning' : 'success',
    );
    pendingSinging.value = undefined;
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastImportSingingFailed'), 'warning');
  } finally {
    singingImporting.value = false;
  }
}

function confirmMidi() {
  const result = pendingMidi.value;
  if (!result || !importIndexes.value.length) return;
  editArranger(t('studio.arranger.cmdImportMidi'), () => {
    const noScoredNotes = parts.value.every((p) => p.events.length === 0);
    if (noScoredNotes && result.bpm >= BPM_LIMIT.min && result.bpm <= BPM_LIMIT.max) bpm.value = Math.round(result.bpm);
    const shiftedBeatMap = result.beatMap.map((t) => ({ ...t, sample: t.sample + leadingSmp }));
    if (noScoredNotes) {
      for (const p of parts.value) {
        p.beatMap = shiftedBeatMap.map((b) => ({ ...b }));
        p.meters = result.meters.map((m) => ({ ...m }));
      }
    }
    const imported = result.parts.filter((_, i) => importIndexes.value.includes(i)).map((source) => {
      const shiftedEvents = source.notes.map((n) => ({ ...n, startSmp: n.startSmp + leadingSmp, endSmp: n.endSmp + leadingSmp }));
      const part: VoiceDraft = {
        ...newEventPart(source.name, 'instrument'),
        midiTrackName: source.name,
        midiControls: source.controls,
        midiLyrics: source.lyrics ?? (result.lyricTracks.length === 1 ? result.lyricTracks[0].lyrics : undefined),
        midiSource: { channel: source.channel, program: source.program },
        muted: source.channel === 10,
        interludeInstrument: source.instrument,
        meters: result.meters.map((m) => ({ ...m })),
        beatMap: shiftedBeatMap.map((b) => ({ ...b })),
        events: shiftedEvents,
      };
      const fmt = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
      part.scoreEditor = fmt.full;
      part.appliedScoreEditor = fmt.full;
      return part;
    });
    parts.value.push(...imported);
    selectPart(imported[0], { stopPlayback: true });
    allTracks.value = true;
    mirrorPrimaryPartToProjectClip();
  });
  const warnHint = result.warnings.length ? ` · ${result.warnings[0]}` : '';
  store.pushToast(t('studio.arranger.toastImportedMidi', { count: importIndexes.value.length, warn: warnHint }), result.warnings.length ? 'warning' : 'success');
  pendingMidi.value = undefined;
}

function acceptNotes(notes: readonly NoteSpan[], existing: readonly EventNote[], vocal = false) {
  for (const n of notes) {
    if (n.endSmp <= n.startSmp || n.startSmp < leadingSmp || n.endSmp > MAX_ARRANGER_SMP) {
      store.pushToast(t('studio.arranger.toastNoteRange15Min'), 'warning');
      return false;
    }
    if (n.midi < 0 || n.midi > 127 || !isValidF0Hz(midiHz(n.midi))) {
      store.pushToast(t('studio.arranger.toastMidiOutOfRange', { hz: midiHz(n.midi).toFixed(1) }), 'warning');
      return false;
    }
    if (conflictsWithNote(existing, n, undefined, vocal)) {
      store.pushToast(vocal ? t('studio.arranger.toastNoteConflictVocal') : t('studio.arranger.toastNoteConflictInst'), 'warning');
      return false;
    }
  }
  return true;
}

function validLyricPosition(row: LyricRow, spans: readonly NoteSpan[], events: readonly EventNote[]) {
  if (!spans.length) return true;
  const rows = active.value.rows;
  const index = rows.indexOf(row);
  if (index < 0) return true;
  const rank = new Map(rows.map((r, i) => [r.id, i]));
  const minStart = Math.min(...spans.map((s) => s.startSmp));
  const maxEnd = Math.max(...spans.map((s) => s.endSmp));
  if (events.some((n) => {
    const other = n.lyricId ? rank.get(n.lyricId) : undefined;
    return other !== undefined && ((other < index && n.endSmp > minStart) || (other > index && n.startSmp < maxEnd));
  })) {
    store.pushToast(t('studio.arranger.toastVocalOrderStrict'), 'warning');
    return false;
  }
  return true;
}

function createNotes(spans: NoteSpan[]) {
  if (active.value.locked || !spans.length) return;
  let autoDefaultRow: LyricRow | undefined;
  if (isVocalTrack.value) {
    if (isLyricsDirty.value) {
      lyricsOpen.value = true;
      store.pushToast(t('studio.arranger.toastParseLyricsFirst'), 'warning', 3200);
      void nextTick(() => {
        const el = document.getElementById('arranger-lyrics');
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) el.focus();
      });
      return;
    }
    if (!nextLyric.value) {
      const lang = active.value.primaryLang ?? 'zh';
      const defaultIpa = defaultVowelIpaForLanguage(lang);
      autoDefaultRow = {
        id: crypto.randomUUID(),
        char: 'a',
        ipa: defaultIpa,
        choices: [...new Set([defaultIpa, 'a', 'ɑ', 'ä'])],
        score: '',
        restBefore: 0,
        language: lang,
      };
    }
  }
  const bindLyric = Boolean(autoDefaultRow) || ((isVocalTrack.value || lyricPencil.value) && Boolean(nextLyric.value));
  const row = autoDefaultRow ?? (bindLyric ? nextLyric.value : undefined);
  const existing = active.value.events;
  if (!acceptNotes(spans, existing, bindLyric)) return;
  if (bindLyric && spans.length > 1) {
    const sortedSpans = [...spans].sort((a, b) => a.startSmp - b.startSmp);
    if (sortedSpans.some((s, i) => i > 0 && s.startSmp < sortedSpans[i - 1].endSmp)) {
      store.pushToast(t('studio.arranger.toastNoteConflictVocal'), 'warning');
      return;
    }
  }
  if (row && !autoDefaultRow && !validLyricPosition(row, spans, existing)) return;
  let insertRowAt = active.value.rows.length;
  if (autoDefaultRow) {
    const minStart = Math.min(...spans.map((s) => s.startSmp));
    const maxEnd = Math.max(...spans.map((s) => s.endSmp));
    const rowSpanMap = new Map<string, { start: number; end: number }>();
    for (const ev of existing) {
      if (!ev.lyricId) continue;
      const prev = rowSpanMap.get(ev.lyricId);
      if (!prev) rowSpanMap.set(ev.lyricId, { start: ev.startSmp, end: ev.endSmp });
      else {
        prev.start = Math.min(prev.start, ev.startSmp);
        prev.end = Math.max(prev.end, ev.endSmp);
      }
    }
    for (const span of rowSpanMap.values()) {
      if (minStart < span.end && maxEnd > span.start) {
        store.pushToast(t('studio.arranger.toastVocalOrderStrict'), 'warning');
        return;
      }
    }
    for (let i = 0; i < active.value.rows.length; i++) {
      const span = rowSpanMap.get(active.value.rows[i].id);
      if (span && span.start > minStart) {
        insertRowAt = i;
        break;
      }
    }
  }
  const notes: EventNote[] = spans.map((n) => ({ ...n, id: crypto.randomUUID(), velocity: 86, lyricId: row?.id }));
  const map = pencilBeatMap.value;
  editArranger(bindLyric ? t('studio.arranger.cmdDrawMelody') : t('studio.arranger.cmdDrawNotes'), () => {
    if (!existing.length && map) {
      active.value.beatMap = map.map((b) => ({ ...b }));
      active.value.meters = sharedBeatSource.value?.meters?.map((m) => ({ ...m })) ?? active.value.meters;
    }
    if (autoDefaultRow) {
      const nextRows = [...active.value.rows];
      nextRows.splice(insertRowAt, 0, autoDefaultRow);
      active.value.rows = nextRows;
      const rebuiltLyrics = buildLyricsTextFromRows(nextRows);
      active.value.lyrics = rebuiltLyrics;
      active.value.appliedLyrics = rebuiltLyrics;
      active.value.appliedDictionaryKey = buildPartDictionaryKey(active.value, effectivePartDictionaryId(active.value));
    }
    active.value.events = [...existing, ...notes];
    scoreDraft.value = null;
    mirrorPrimaryPartToProjectClip();
  });
  activeRowId.value = row?.id ?? notes[0].id;
  activeNoteIndex.value = 0;
  if (bindLyric && !nextLyric.value) lyricPencil.value = false;
}

function toggleRangeLyrics() {
  if (active.value.locked || !nextLyric.value) return;
  if (!rangeLyrics.value && !referenceTimeline.value?.notes.length && !timing.value.notes.length) {
    referencePartId.value = parts.value.find((p) => p !== active.value && trackTimelines.value.get(p.id)?.notes.length)?.id ?? '';
  }
  rangeLyrics.value = !rangeLyrics.value;
  pencil.value = false;
  lyricPencil.value = false;
  pitchTool.value = 'notes';
}

function assignSelectedLyrics(hits: RollNote[]) {
  if (!rangeLyrics.value || active.value.locked || !hasUnboundLyrics.value || !nextLyric.value) return;
  const row = nextLyric.value;
  if (!hits.length) return;
  const events = active.value.events;
  const source = referencePart.value;
  const selected: EventNote[] = source
    ? hits.map((n) => ({
      id: crypto.randomUUID(),
      midi: n.midi + fitTranspose.value,
      startSmp: n.startSmp,
      endSmp: n.endSmp,
      velocity: n.velocity ?? 86,
    }))
    : events.filter((n) => hits.some((hit) => hit.eventId === n.id));
  selected.sort((a, b) => a.startSmp - b.startSmp);
  if (!selected.length) return;
  if (selected.some((n, i) => n.lyricId || (i > 0 && n.startSmp < selected[i - 1].endSmp))) {
    store.pushToast(t('studio.arranger.toastSelectSequentialNotes'), 'warning');
    return;
  }
  const outside = source ? events : events.filter((n) => !selected.includes(n));
  if (!validLyricPosition(row, selected, outside) || !acceptNotes(selected, outside, true)) return;
  editArranger(t('studio.arranger.cmdDragAssignLyrics'), () => {
    for (const n of selected) n.lyricId = row.id;
    if (source) {
      if (!events.length) {
        active.value.beatMap = referenceBeats.value?.map((b) => ({ ...b }));
        active.value.meters = source.meters?.map((m) => ({ ...m })) ?? active.value.meters;
      }
      active.value.events = [...events, ...selected];
    }
    scoreDraft.value = null;
    mirrorPrimaryPartToProjectClip();
  });
  selectRow(row.id, 0, false);
  if (!nextLyric.value) rangeLyrics.value = false;
}

function changeEvent(id: string, midi: number, startSmp: number, endSmp: number) {
  const event = active.value.events.find((n) => n.id === id);
  if (!event || active.value.locked || endSmp <= startSmp) return;
  const others = active.value.events.filter((n) => n.id !== id);
  if (!acceptNotes([{ midi, startSmp, endSmp }], others, Boolean(event.lyricId))) return;
  if (event.lyricId) {
    const row = active.value.rows.find((r) => r.id === event.lyricId);
    if (row) {
      const groupSpans = [
        ...others.filter((n) => n.lyricId === row.id),
        { midi, startSmp, endSmp },
      ];
      if (!validLyricPosition(row, groupSpans, others.filter((n) => n.lyricId !== row.id))) return;
    }
  }
  editArranger(t('studio.arranger.cmdMoveResizeNote'), () => {
    Object.assign(event, { midi, startSmp, endSmp });
    scoreDraft.value = null;
    mirrorPrimaryPartToProjectClip();
  });
}

function deleteEvent(id: string) {
  if (active.value.locked) return;
  if (!active.value.events.some((n) => n.id === id)) return;
  editArranger(t('studio.arranger.cmdDeleteNote'), () => {
    active.value.events = active.value.events.filter((n) => n.id !== id);
    active.value.pitchPins = restrictArrangerPitchPins(active.value.pitchPins ?? [], active.value.events.filter((n) => n.lyricId));
    scoreDraft.value = null;
    voicePopupAnchor.value = undefined;
    mirrorPrimaryPartToProjectClip();
  });
}

function includedInMix(part: VoiceDraft) {
  if (part.events.length === 0) return false;
  if (hasSoloTrack.value) return Boolean(part.solo);
  return !part.muted;
}

function isEmptyPart(part: VoiceDraft) {
  return !part.events.length && !part.lyrics.trim() && !part.scoreEditor.trim() && !part.rows.length && !part.reconstructedRef;
}

const exampleOptions = computed(() => {
  void currentLocale.value;
  return ARRANGER_EXAMPLES.map((item) => ({
    value: item.id,
    label: item.title,
    badge: item.badge,
    group: item.group,
  }));
});

const activeExampleCredit = computed(() => {
  void currentLocale.value;
  const byId = getArrangerExample(active.value.exampleId)?.credit;
  if (byId) return byId;
  return ARRANGER_EXAMPLES.find((item) => item.title === active.value.name)?.credit ?? '';
});

function onSelectExample(val: string | number) {
  const id = String(val);
  if (!id) return;
  void loadExample(id);
}

function accompanimentRegionsToSamples(
  regions: readonly ArrangerAccompanimentRegion[] | undefined,
  beatMap: readonly BeatChange[],
): InstrumentRegion[] | undefined {
  if (!regions?.length) return undefined;
  return regions.map((region) => {
    const startSmp = gridSample(region.startBeat, beatMap);
    const endSmp = Math.max(startSmp + 1, gridSample(region.endBeat, beatMap));
    return { startSmp, endSmp, instrument: region.instrument };
  });
}

function applyAccompanimentTremolo(
  events: EventNote[],
  voice: Instrument,
  minBeats: number | undefined,
  beatMap: readonly BeatChange[],
): EventNote[] {
  if (!minBeats || !supportsTremolo(voice)) return events;
  return events.map((note) => {
    const durationBeats = gridBeat(note.endSmp, beatMap) - gridBeat(note.startSmp, beatMap);
    return durationBeats >= minBeats - 1e-3 ? { ...note, tremolo: true } : note;
  });
}

async function loadExample(exampleId: string = DEFAULT_ARRANGER_EXAMPLE.id) {
  const song = getArrangerExample(exampleId);
  if (!song) return;
  const original = active.value;
  const request = ++pronunciationRequest;
  busyLyrics.value = true;
  try {
    const exampleStandard = standard.value;

    // Built-in full multi-track .vcproj arrangement example (e.g. guanshanjiu.vcproj, bishangguan.vcproj)
    if (song.vcprojFile) {
      const resp = await fetch(`${import.meta.env.BASE_URL}examples/${encodeURIComponent(song.vcprojFile)}`);
      if (!resp.ok) throw new Error(t('studio.arranger.errReadExampleProject', { file: song.vcprojFile }));
      const parsed = await resp.json() as unknown;
      const rawState = extractArrangementStateFromVcproj(parsed) as StoredArrangerDraft | null;
      if (!rawState) throw new Error(t('studio.arranger.errReadExampleProject', { file: song.vcprojFile }));
      const validParts = rawState.parts.every((p) =>
        p && typeof p.id === 'string' && typeof p.lyrics === 'string' && typeof p.scoreEditor === 'string'
        && Array.isArray(p.rows) && p.rows.every((r) => r && Array.isArray(r.choices))
        && (!p.events || (Array.isArray(p.events) && p.events.every((n) =>
          Number.isInteger(n.midi) && n.midi >= 0 && n.midi <= 127
          && Number.isSafeInteger(n.startSmp) && Number.isSafeInteger(n.endSmp) && n.endSmp > n.startSmp))),
      );
      if (!validParts) throw new Error(t('studio.arranger.errReadExampleProject', { file: song.vcprojFile }));
      if (!alive || request !== pronunciationRequest || active.value !== original) return;
      const normalized = normalizeStoredDraft(rawState);
      for (const part of normalized.parts) {
        part.exampleId = song.id;
      }
      const primary = normalized.parts.find((p) => p.trackKind === 'vocal') ?? normalized.parts[0];
      editArranger(t('studio.arranger.cmdLoadExample'), () => {
        stopInstrumentPreview();
        stopVoicePreview(true);
        for (const existing of parts.value) invalidatePartVoiceCache(existing);
        renderedVoice.value = undefined;
        scoreDraft.value = null;
        selectedRange.value = undefined;
        parts.value = normalized.parts;
        tonic.value = normalized.tonic;
        bpm.value = normalized.bpm;
        notation.value = normalized.notation;
        standard.value = normalized.standard;
        if (normalized.gridDivision !== undefined) gridDivision.value = normalized.gridDivision;
        referencePartId.value = normalized.referencePartId ?? '';
        selectPart(primary, { stopPlayback: true });
        allTracks.value = true;
        activeRowId.value = primary.rows[0]?.id ?? null;
        activeNoteIndex.value = 0;
        setPlaybackCursor(0);
        mirrorPrimaryPartToProjectClip();
      });
      void nextTick(() => roll.value?.centerPitch());
      store.pushToast(t('studio.arranger.toastLoadedProjectExample', { title: song.title, count: normalized.parts.length }), 'success', 2400);
      return;
    }

    // Pure multi-track MIDI example (e.g. 逐字旋律与和弦.mid)
    if (song.midiOnly && song.midiFile) {
      const resp = await fetch(`${import.meta.env.BASE_URL}examples/${song.midiFile}`);
      if (!resp.ok) throw new Error(t('studio.arranger.errReadExampleMidi', { file: song.midiFile }));
      const midiResult = readMidiParts(new Uint8Array(await resp.arrayBuffer()));
      if (!alive || request !== pronunciationRequest || active.value !== original) return;
      editArranger(t('studio.arranger.cmdLoadExample'), () => {
        const noScoredNotes = parts.value.every((p) => p.events.length === 0);
        if (noScoredNotes && midiResult.bpm >= BPM_LIMIT.min && midiResult.bpm <= BPM_LIMIT.max) bpm.value = Math.round(midiResult.bpm);
        const shiftedBeatMap = midiResult.beatMap.map((t) => ({ ...t, sample: t.sample + leadingSmp }));
        if (noScoredNotes) {
          for (const p of parts.value) {
            p.beatMap = shiftedBeatMap.map((b) => ({ ...b }));
            p.meters = midiResult.meters.map((m) => ({ ...m }));
          }
        }
        const imported = midiResult.parts.map((source) => {
          const shiftedEvents = source.notes.map((n) => ({ ...n, startSmp: n.startSmp + leadingSmp, endSmp: n.endSmp + leadingSmp }));
          const part: VoiceDraft = {
            ...newEventPart(source.name, 'instrument'),
            exampleId: song.id,
            midiTrackName: source.name,
            midiControls: source.controls,
            midiLyrics: source.lyrics ?? (midiResult.lyricTracks.length === 1 ? midiResult.lyricTracks[0].lyrics : undefined),
            midiSource: { channel: source.channel, program: source.program },
            muted: source.channel === 10,
            interludeInstrument: source.instrument,
            meters: midiResult.meters.map((m) => ({ ...m })),
            beatMap: shiftedBeatMap.map((b) => ({ ...b })),
            events: shiftedEvents,
          };
          const fmt = formatEventsAsNotation(part.events, part.rows, tonic.value, bpm.value, notation.value, leadingSmp, part.beatMap);
          part.scoreEditor = fmt.full;
          part.appliedScoreEditor = fmt.full;
          return part;
        });
        if (parts.value.length === 1 && isEmptyPart(parts.value[0])) {
          parts.value = imported;
        } else {
          parts.value.push(...imported);
        }
        selectPart(imported[0], { stopPlayback: true });
        allTracks.value = true;
        mirrorPrimaryPartToProjectClip();
      });
      void nextTick(() => roll.value?.centerPitch());
      store.pushToast(t('studio.arranger.toastLoadedMidiExample', { title: song.title, count: midiResult.parts.length }), 'success', 2200);
      return;
    }

    const lyrics = song.lyrics;
    const rawReadings = lyrics.trim()
      ? await analyzeLyrics(lyrics, exampleStandard, voice.value?.speaker ?? 'JD2', false)
      : [];
    const readings = isMandarinArrangerDictionary(exampleStandard)
      ? applyMandarinReadingOverrides(rawReadings, song.readingOverrides, exampleStandard)
      : rawReadings;
    if (!alive || request !== pronunciationRequest || active.value !== original || standard.value !== exampleStandard) return;

    const useExampleSettings = parts.value.every((p) => p.events.length === 0);
    const nextTonic = useExampleSettings ? song.tonic : tonic.value;
    const nextBpm = useExampleSettings ? song.bpm : bpm.value;

    // Prefer authentic multi-track MIDI if configured and available; fall back cleanly to compiling score directly
    let midiResult: ReturnType<typeof readMidiParts> | undefined;
    if (song.midiFile) {
      try {
        const resp = await fetch(`${import.meta.env.BASE_URL}examples/${encodeURIComponent(song.midiFile)}`);
        if (resp.ok) midiResult = readMidiParts(new Uint8Array(await resp.arrayBuffer()));
      } catch {
        midiResult = undefined;
      }
      if (!alive || request !== pronunciationRequest || active.value !== original) return;
    }

    const melody = midiResult?.parts.find((p) => p.lyrics?.length);
    const extraTracks = midiResult?.parts.filter((p) => p !== melody) ?? [];

    if (melody && midiResult && readings.length > 0) {
      const vocalRows = readings.filter((r) => !r.instrumental);
      const melodyNotes = fitMelody(vocalRows, melody.notes, melody.lyrics);
      const offset = (n: EventNote): EventNote => ({ ...n, startSmp: n.startSmp + leadingSmp, endSmp: n.endSmp + leadingSmp });
      const beatMap = midiResult.beatMap.map((t) => ({ ...t, sample: t.sample + leadingSmp }));
      editArranger(t('studio.arranger.cmdLoadExample'), () => {
        if (!parts.value.length || !isEmptyPart(original) || original.referenceAssetId) {
          const fresh = newEventPart(song.title, 'vocal');
          parts.value.push(fresh);
          selectPart(fresh, { stopPlayback: true });
        }
        if (useExampleSettings) {
          for (const existingPart of parts.value) {
            if (existingPart.events.length === 0) {
              existingPart.beatMap = beatMap.map((b) => ({ ...b }));
              existingPart.meters = midiResult!.meters.map((m) => ({ ...m }));
            }
          }
        }
        const part = active.value;
        tonic.value = nextTonic;
        bpm.value = nextBpm;
        notation.value = song.notation;
        part.name = song.title;
        part.trackKind = 'vocal';
        part.exampleId = song.id;
        part.lyrics = lyrics;
        part.appliedLyrics = lyrics;
        part.appliedDictionaryKey = buildPartDictionaryKey(part, exampleStandard);
        part.rows = vocalRows;
        part.events = melodyNotes.map(offset);
        part.beatMap = beatMap;
        part.meters = midiResult!.meters;
        part.midiSource = { channel: melody.channel, program: melody.program };
        part.midiLyrics = melody.lyrics;
        part.beatsPerMeasure = song.beatsPerMeasure;
        part.interludeInstrument = 'piano';
        part.gain = song.vocalGain ?? 1;
        if (song.speakerReferenceId !== undefined) part.speakerReferenceId = song.speakerReferenceId;
        else delete part.speakerReferenceId;
        if (song.dampingRate !== undefined) part.dampingRate = song.dampingRate;
        const fmt = formatEventsAsNotation(part.events, part.rows, nextTonic, nextBpm, song.notation, leadingSmp, beatMap);
        part.scoreEditor = fmt.full;
        part.appliedScoreEditor = fmt.full;

        for (const [extraIdx, extra] of extraTracks.entries()) {
          const accSpec = song.accompaniments?.find((a) => a.name === extra.name) ?? song.accompaniments?.[extraIdx];
          const resolvedInstrument = accSpec?.instrument
            ?? (extra.instrument !== 'piano' ? extra.instrument : (song.interludeInstrument ?? 'piano'));
          const extraPart: VoiceDraft = {
            ...newEventPart(extra.name || accSpec?.name || t('studio.arranger.exampleInterludeName', { title: song.title }), 'instrument'),
            exampleId: song.id,
            events: applyAccompanimentTremolo(extra.notes.map(offset), resolvedInstrument, accSpec?.tremoloMinBeats, beatMap),
            beatMap: beatMap.map((b) => ({ ...b })),
            meters: midiResult!.meters.map((m) => ({ ...m })),
            midiSource: { channel: extra.channel, program: extra.program },
            interludeInstrument: resolvedInstrument,
            gain: accSpec?.gain ?? 1,
            instrumentRegions: accompanimentRegionsToSamples(accSpec?.regions, beatMap),
          };
          extraPart.scoreEditor = formatEventsAsNotation(extraPart.events, [], nextTonic, nextBpm, song.notation, leadingSmp, beatMap).full;
          extraPart.appliedScoreEditor = extraPart.scoreEditor;
          parts.value.push(extraPart);
        }
        if (extraTracks.length > 0) allTracks.value = true;

        activeRowId.value = part.rows[0]?.id ?? null;
        activeNoteIndex.value = 0;
        scoreDraft.value = null;
        lyricsOpen.value = true;
        pitchTool.value = 'notes';
        stopInstrumentPreview();
        mirrorPrimaryPartToProjectClip();
      });
    } else {
      const instrumentalOnly = readings.length === 0;
      if (!instrumentalOnly) {
        const distributed = distributeScore(song.score, nextTonic, nextBpm, readings, song.notation);
        if (!distributed.ok) {
          store.pushToast(distributed.issue.message, 'warning');
          return;
        }
      }
      const parsed = parseScoreToEvents(song.score, readings, nextTonic, nextBpm, song.notation, leadingSmp, { instrumental: instrumentalOnly });
      if (!parsed.ok) {
        store.pushToast(parsed.message, 'warning');
        return;
      }
      const accBeatMap: BeatChange[] = parsed.beatMap?.length
        ? parsed.beatMap
        : [{ beat: 0, sample: leadingSmp, samplesPerBeat: (SAMPLE_RATE_HZ * 60) / nextBpm }];
      const parsedAccompaniments = (song.accompaniments ?? []).flatMap((acc) => {
        const res = parseScoreToEvents(acc.score, [], nextTonic, nextBpm, song.notation, leadingSmp, {
          instrumental: true,
          beatMap: accBeatMap,
        });
        return res.ok ? [{ acc, events: res.events }] : [];
      });
      editArranger(t('studio.arranger.cmdLoadExample'), () => {
        if (!parts.value.length || !isEmptyPart(original) || original.referenceAssetId) {
          const fresh = newEventPart(song.title, instrumentalOnly ? 'instrument' : 'vocal');
          parts.value.push(fresh);
          selectPart(fresh, { stopPlayback: true });
        }
        const part = active.value;
        tonic.value = nextTonic;
        bpm.value = nextBpm;
        notation.value = song.notation;
        part.name = song.title;
        part.trackKind = instrumentalOnly ? 'instrument' : 'vocal';
        part.exampleId = song.id;
        part.lyrics = lyrics;
        part.appliedLyrics = lyrics;
        part.appliedDictionaryKey = buildPartDictionaryKey(part, exampleStandard);
        part.rows = readings;
        part.events = parsed.events;
        part.beatMap = parsed.beatMap;
        part.meters = [{ beat: 0, numerator: song.beatsPerMeasure, denominator: 4 }];
        part.beatsPerMeasure = song.beatsPerMeasure;
        part.interludeInstrument = parsedAccompaniments.length > 0 ? 'piano' : (song.interludeInstrument ?? 'piano');
        part.gain = song.vocalGain ?? 1;
        if (song.speakerReferenceId !== undefined) part.speakerReferenceId = song.speakerReferenceId;
        else delete part.speakerReferenceId;
        if (song.dampingRate !== undefined) part.dampingRate = song.dampingRate;
        part.scoreEditor = song.score;
        part.appliedScoreEditor = song.score;

        for (const { acc, events } of parsedAccompaniments) {
          const accPart: VoiceDraft = {
            ...newEventPart(acc.name, 'instrument'),
            exampleId: song.id,
            events: applyAccompanimentTremolo(events, acc.instrument, acc.tremoloMinBeats, accBeatMap),
            beatMap: accBeatMap.map((b) => ({ ...b })),
            meters: [{ beat: 0, numerator: song.beatsPerMeasure, denominator: 4 }],
            beatsPerMeasure: song.beatsPerMeasure,
            interludeInstrument: acc.instrument,
            midiProgram: instrumentPrograms[acc.instrument],
            gain: acc.gain ?? 1,
            instrumentRegions: accompanimentRegionsToSamples(acc.regions, accBeatMap),
            scoreEditor: acc.score,
            appliedScoreEditor: acc.score,
          };
          parts.value.push(accPart);
        }
        if (parsedAccompaniments.length > 0) allTracks.value = true;

        activeRowId.value = part.rows[0]?.id ?? null;
        activeNoteIndex.value = 0;
        scoreDraft.value = null;
        lyricsOpen.value = !instrumentalOnly;
        pitchTool.value = 'notes';
        stopInstrumentPreview();
        mirrorPrimaryPartToProjectClip();
      });
    }
    void nextTick(() => roll.value?.centerPitch());
    store.pushToast(t('studio.arranger.toastLoadedExample', { title: song.title, notation: getScoreNotationMeta(song.notation).shortLabel }), 'success', 2200);
  } catch (error) {
    if (request === pronunciationRequest) {
      store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastLoadExampleFailed'), 'warning');
    }
  } finally {
    if (request === pronunciationRequest) busyLyrics.value = false;
  }
}

function removePart(partToRemove: VoiceDraft = active.value) {
  if (!parts.value.length || partToRemove.locked) return;
  const nextPart = parts.value.find((part) => part.id !== partToRemove.id);
  editArranger(t('studio.arranger.cmdRemoveTrack'), () => {
    if (active.value.id === partToRemove.id) selectPart(nextPart ?? emptyView, { stopPlayback: true });
    if (referencePartId.value === partToRemove.id) referencePartId.value = '';
    if (renamingId.value === partToRemove.id) renamingId.value = '';
    parts.value = parts.value.filter((part) => part.id !== partToRemove.id);
    if (!parts.value.length) {
      voicePopupAnchor.value = undefined;
      phonationPopupAnchor.value = undefined;
    }
    renderedVoice.value = undefined;
    mirrorPrimaryPartToProjectClip();
  });
}

function removeAllParts() {
  if (!parts.value.length) return;
  const remaining = parts.value.filter((part) => part.locked);
  if (remaining.length === parts.value.length) {
    store.pushToast(t('studio.arranger.toastUnlockFirst'), 'info');
    return;
  }
  editArranger(t('studio.arranger.cmdClearTracks'), () => {
    const remainingIds = new Set(remaining.map((part) => part.id));
    if (!remainingIds.has(active.value.id)) selectPart(remaining[0] ?? emptyView, { stopPlayback: true });
    if (referencePartId.value && !remainingIds.has(referencePartId.value)) referencePartId.value = '';
    if (renamingId.value && !remainingIds.has(renamingId.value)) renamingId.value = '';
    parts.value = remaining;
    voicePopupAnchor.value = undefined;
    phonationPopupAnchor.value = undefined;
    renderedVoice.value = undefined;
    mirrorPrimaryPartToProjectClip();
  });
  if (remaining.length > 0) {
    store.pushToast(t('studio.arranger.toastClearKeptLocked', { count: remaining.length }), 'info', 2800);
  }
}

async function applyLyrics(): Promise<boolean> {
  const part = active.value;
  if (part.lyrics.length > 3000) {
    store.pushToast(t('studio.arranger.toastLyricsTooLong'), 'warning');
    return false;
  }
  const id = ++pronunciationRequest;
  const lyrics = part.lyrics;
  const partDictId = effectivePartDictionaryId(part);
  const dictKey = buildPartDictionaryKey(part, partDictId);
  const refreshIpa = part.appliedDictionaryKey !== dictKey || lyrics === part.appliedLyrics;
  busyLyrics.value = true;
  try {
    const rawReadings = await analyzeLyrics(lyrics, partDictId, voice.value?.speaker ?? 'JD2', true, {
      primaryLang: part.primaryLang,
      secondaryLang: part.secondaryLang,
      singing: true,
      bpm: bpm.value,
    });
    if (id !== pronunciationRequest || part !== active.value || lyrics !== part.lyrics) return false;
    const readings = applyExampleReadingOverridesIfMatched(part, lyrics, rawReadings, partDictId);
    const oldVocal = part.rows.filter((row) => !row.instrumental);
    const merged = rebindLyrics(oldVocal, readings, {
      refreshIpa,
      keepToneWhenMissing: false,
    });
    const validIds = new Set(merged.map((r) => r.id));
    editArranger(t('studio.arranger.cmdParseLyrics'), () => {
      part.rows = merged;
      part.appliedLyrics = lyrics;
      part.appliedDictionaryKey = dictKey;
      if (merged.length > 0) part.trackKind = 'vocal';
      // Unbind events belonging to removed rows
      part.events = part.events.map((ev) => (ev.lyricId && !validIds.has(ev.lyricId) ? { ...ev, lyricId: undefined } : ev));
      if (!part.rows.some((row) => row.id === activeRowId.value)) activeRowId.value = part.rows[0]?.id ?? null;
      activeNoteIndex.value = 0;
      scoreDraft.value = null;
      invalidatePartVoiceCache(part);
      stopInstrumentPreview();
      mirrorPrimaryPartToProjectClip();
    }, 'lyrics');
    const unread = part.rows.filter((row) => !row.instrumental && !row.ipa.trim());
    if (unread.length) {
      store.pushToast(t('studio.arranger.toastFillIpaList', { chars: unread.map((row) => row.char).slice(0, 5).join(', ') }), 'warning');
    }
    return true;
  } catch (error) {
    if (id === pronunciationRequest) store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastParseLyricsFailed'), 'warning');
    return false;
  } finally {
    if (id === pronunciationRequest) busyLyrics.value = false;
  }
}

function updateRowScore(row: LyricRow, text: string) {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const replaced = replaceSyllableEventsFromCell(
    active.value.events,
    row,
    text,
    tonic.value,
    bpm.value,
    notation.value,
    leadingSmp,
    cursorSmp.value,
    active.value.beatMap,
  );
  if (!replaced.ok) {
    store.pushToast(replaced.message, 'warning');
    return;
  }
  const otherEvents = active.value.events.filter((n) => n.lyricId !== row.id);
  if (replaced.inserted.length > 0) {
    if (!acceptNotes(replaced.inserted, otherEvents, true)) return;
    if (!validLyricPosition(row, replaced.inserted, otherEvents)) return;
  }
  editArranger(t('studio.arranger.cmdEditCellScore'), () => {
    active.value.events = replaced.events;
    row.score = text.trim();
    scoreDraft.value = null;
    stopInstrumentPreview();
    mirrorPrimaryPartToProjectClip();
  });
  if (replaced.inserted.length > 0) void ringKey(replaced.inserted[0].midi);
}

function wrapScoreDraft() {
  const raw = scoreInput.value.trim();
  if (!raw) {
    store.pushToast(t('studio.arranger.toastScoreEmpty'), 'info');
    return;
  }
  if (/[《〈]/u.test(raw)) {
    store.pushToast(t('studio.arranger.toastScoreAlreadyWrapped'), 'info');
    return;
  }
  const res = wrapRawScoreAsSyllables(raw, tonic.value, bpm.value, notation.value);
  if (!res.ok) {
    store.pushToast(res.issue.message, 'warning');
    return;
  }
  scoreDraft.value = res.score;
  store.pushToast(t('studio.arranger.toastWrappedScore', { count: res.count }), 'success', 2200);
}

async function copyInlineScore() {
  const text = eventNotation.value.inlineFull || scoreInput.value.trim();
  if (!text) {
    store.pushToast(t('studio.arranger.toastNoCopyableScore'), 'info');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    store.pushToast(t('studio.arranger.toastCopiedInlineScore', { notation: activeNotationMeta.value.shortLabel }), 'success', 2200);
  } catch {
    store.pushToast(t('studio.arranger.toastCopyFallback'), 'warning');
  }
}

async function applyScore() {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const raw = scoreInput.value.trim();
  if (!raw) {
    editArranger(t('studio.arranger.cmdClearTrackNotes'), () => {
      active.value.events = [];
      active.value.beatMap = undefined;
      active.value.scoreEditor = '';
      active.value.appliedScoreEditor = '';
      scoreDraft.value = null;
      stopInstrumentPreview();
      mirrorPrimaryPartToProjectClip();
    }, 'score');
    return;
  }

  // If lyrics were edited but not yet applied, auto-parse lyrics seamlessly first
  if (active.value.lyrics.trim() && isLyricsDirty.value) {
    const ok = await applyLyrics();
    if (!ok) return;
  }

  const hasSyllableGroups = /[《〈]/u.test(raw);
  const currentPart = active.value;

  // Support inline lyric score input (`汉《[3]/ [2]/》 皇《[1]/ 6/》`) even when lyrics box is empty
  if (hasSyllableGroups && currentPart.rows.length === 0) {
    const probe = parseScoreToEvents(raw, [], tonic.value, bpm.value, notation.value, leadingSmp, { instrumental: false });
    if (!probe.ok) {
      store.pushToast(probe.message, 'warning');
      return;
    }
    if (probe.inlineLyrics?.length) {
      const joined = probe.inlineLyrics.join(probe.inlineLyrics.some((w) => /^[A-Za-z]/u.test(w)) ? ' ' : '');
      const readings = await analyzeLyrics(joined, effectivePartDictionaryId(currentPart), voice.value?.speaker ?? 'JD2', true, {
        primaryLang: currentPart.primaryLang,
        secondaryLang: currentPart.secondaryLang,
        singing: true,
        bpm: bpm.value,
      });
      if (!alive || active.value !== currentPart) return;
      const bound = parseScoreToEvents(raw, readings, tonic.value, bpm.value, notation.value, leadingSmp, {
        instrumental: false,
        beatMap: currentPart.beatMap ?? pencilBeatMap.value,
      });
      if (!bound.ok) {
        store.pushToast(bound.message, 'warning');
        return;
      }
      editArranger(t('studio.arranger.cmdApplyInlineScore'), () => {
        currentPart.trackKind = 'vocal';
        currentPart.lyrics = joined;
        currentPart.appliedLyrics = joined;
        currentPart.rows = readings;
        currentPart.events = bound.events;
        currentPart.beatMap = bound.beatMap;
        currentPart.pitchPins = restrictArrangerPitchPins(currentPart.pitchPins ?? [], bound.events.filter((n) => n.lyricId));
        scoreDraft.value = null;
        if (!currentPart.rows.some((r) => r.id === activeRowId.value)) activeRowId.value = currentPart.rows[0]?.id ?? null;
        activeNoteIndex.value = 0;
        stopInstrumentPreview();
        mirrorPrimaryPartToProjectClip();
      }, 'score');
      void nextTick(() => roll.value?.centerPitch());
      store.pushToast(t('studio.arranger.toastAppliedInlineScore', { syllables: readings.length, notes: bound.events.length }), 'success', 2200);
      return;
    }
    store.pushToast(t('studio.arranger.toastInlineNeedLyrics'), 'warning');
    return;
  }

  const instrumentalMode = currentPart.rows.length === 0 && !hasSyllableGroups;
  const parsed = parseScoreToEvents(
    raw,
    currentPart.rows,
    tonic.value,
    bpm.value,
    notation.value,
    leadingSmp,
    { instrumental: instrumentalMode, beatMap: currentPart.beatMap ?? pencilBeatMap.value },
  );
  if (!parsed.ok) {
    store.pushToast(parsed.message, 'warning');
    return;
  }

  editArranger(t('studio.arranger.cmdApplyScore'), () => {
    currentPart.events = parsed.events;
    currentPart.beatMap = parsed.beatMap;
    currentPart.pitchPins = restrictArrangerPitchPins(currentPart.pitchPins ?? [], parsed.events.filter((n) => n.lyricId));
    scoreDraft.value = null;
    if (!currentPart.rows.some((row) => row.id === activeRowId.value)) {
      activeRowId.value = currentPart.rows[0]?.id ?? parsed.events[0]?.id ?? null;
    }
    activeNoteIndex.value = 0;
    stopInstrumentPreview();
    mirrorPrimaryPartToProjectClip();
  }, 'score');
  void nextTick(() => roll.value?.centerPitch());
}

function selectRow(id: string, note: number, fromTable: boolean) {
  if (id !== activeRowId.value || note !== activeNoteIndex.value) {
    voicePopupAnchor.value = undefined;
    phonationPopupAnchor.value = undefined;
  }
  activeRowId.value = id;
  activeNoteIndex.value = note;
  if (fromTable) roll.value?.showRow(id);
  else scrollLeftTableRow(id);
}

function onRollPanelScroll() {
  if (voicePopupAnchor.value) positionVoicePopup();
  if (phonationPopupAnchor.value) positionPhonationPopup();
}

function positionVoicePopup() {
  const anchor = voicePopupAnchor.value;
  if (!anchor) return;
  const panel = rollPanel.value;
  const popup = voicePopup.value;
  const viewport = anchor.closest('.piano-scroll');
  if (!panel || !popup || !viewport) return;
  const note = anchor.getBoundingClientRect();
  const view = viewport.getBoundingClientRect();
  if (!anchor.isConnected || note.right <= view.left || note.left >= view.right || note.bottom <= view.top || note.top >= view.bottom) {
    voicePopupAnchor.value = undefined;
    return;
  }
  const bounds = panel.getBoundingClientRect();
  const scale = bounds.width / Math.max(1, panel.offsetWidth);
  const x = ((note.left + note.right) / 2 - bounds.left) / scale;
  const y = (note.top - bounds.top) / scale;
  const above = y - popup.offsetHeight >= 12;
  const left = Math.max(8, Math.min(panel.clientWidth - popup.offsetWidth - 8, x - popup.offsetWidth / 2));
  const below = (note.bottom - bounds.top) / scale + 8;
  const top = Math.max(8, Math.min(panel.clientHeight - popup.offsetHeight - 8, above ? y - popup.offsetHeight - 8 : below));
  voicePopupPosition.value = {
    left: `${left}px`,
    top: `${top}px`,
    arrow: `${Math.max(14, Math.min(popup.offsetWidth - 14, x - left))}px`,
    above,
  };
}

function positionPhonationPopup() {
  const anchor = phonationPopupAnchor.value;
  if (!anchor) return;
  const panel = rollPanel.value;
  const popup = phonationPopup.value;
  const viewport = anchor.closest('.piano-scroll');
  if (!panel || !popup || !viewport) return;
  const rect = anchor.getBoundingClientRect();
  const view = viewport.getBoundingClientRect();
  if (!anchor.isConnected || rect.right <= view.left || rect.left >= view.right || rect.bottom <= view.top || rect.top >= view.bottom) {
    phonationPopupAnchor.value = undefined;
    return;
  }
  const bounds = panel.getBoundingClientRect();
  const scale = bounds.width / Math.max(1, panel.offsetWidth);
  const x = ((rect.left + rect.right) / 2 - bounds.left) / scale;
  const below = (rect.bottom - bounds.top) / scale + 8;
  const left = Math.max(8, Math.min(panel.clientWidth - popup.offsetWidth - 8, x - popup.offsetWidth / 2));
  const top = Math.max(8, Math.min(panel.clientHeight - popup.offsetHeight - 8, below));
  phonationPopupPosition.value = {
    left: `${left}px`,
    top: `${top}px`,
    arrow: `${Math.max(14, Math.min(popup.offsetWidth - 14, x - left))}px`,
    above: false,
  };
}

function openVoicePopup(rowId: string, note: number, anchor: HTMLButtonElement) {
  phonationPopupAnchor.value = undefined;
  selectRow(rowId, note, false);
  voicePopupAnchor.value = anchor;
  void nextTick(positionVoicePopup);
}

function closeVoicePopup() {
  voicePopupAnchor.value?.focus({ preventScroll: true });
  voicePopupAnchor.value = undefined;
  phonationPopupAnchor.value = undefined;
}

function openPhonationPopup(rowId: string, anchor: HTMLElement) {
  const row = active.value.rows.find((item) => item.id === rowId);
  if (!row || row.instrumental || row.breath || row.clClosure) return;
  voicePopupAnchor.value = undefined;
  if (activeRowId.value !== rowId) {
    selectRow(rowId, 0, false);
  }
  phonationPopupAnchor.value = anchor;
  void nextTick(positionPhonationPopup);
}

function closePhonationPopup() {
  phonationPopupAnchor.value = undefined;
}

const ARRANGER_PHONATION_OPTIONS = computed<ReadonlyArray<{
  id: ArrangerPhonationMode;
  label: string;
  short: string;
  voqs: string;
}>>(() => [
  { id: 'modal', label: t('studio.arranger.phonation.modal'), short: '', voqs: 'V' },
  { id: 'breathy', label: t('studio.arranger.phonation.breathy'), short: t('studio.arranger.phonation.breathyShort'), voqs: 'V̤' },
  { id: 'voiceless', label: t('studio.arranger.phonation.voiceless'), short: t('studio.arranger.phonation.voicelessShort'), voqs: 'V̥' },
  { id: 'pressed', label: t('studio.arranger.phonation.pressed'), short: t('studio.arranger.phonation.pressedShort'), voqs: 'V͈' },
  { id: 'falsetto', label: t('studio.arranger.phonation.falsetto'), short: t('studio.arranger.phonation.falsettoShort'), voqs: 'F' },
  { id: 'creaky', label: t('studio.arranger.phonation.creaky'), short: t('studio.arranger.phonation.creakyShort'), voqs: 'V̰' },
]);

const LARYNX_PRESETS = computed<ReadonlyArray<{ label: string; value: number }>>(() => [
  { label: t('studio.arranger.larynx.low'), value: -0.6 },
  { label: t('studio.arranger.larynx.neutral'), value: 0 },
  { label: t('studio.arranger.larynx.high'), value: 0.6 },
]);

function rowPhonationBadge(row?: LyricRow): string | undefined {
  if (!row || !hasCustomArrangerPhonation(row)) return undefined;
  const partsBadge: string[] = [];
  if (row.phonation && row.phonation !== 'modal') {
    const opt = ARRANGER_PHONATION_OPTIONS.value.find((o) => o.id === row.phonation);
    if (opt?.short) partsBadge.push(opt.short);
  }
  if (typeof row.larynxHeightCm === 'number' && Math.abs(row.larynxHeightCm) > 0.05) {
    partsBadge.push(row.larynxHeightCm > 0 ? t('studio.arranger.larynx.upShort') : t('studio.arranger.larynx.downShort'));
  }
  return partsBadge.length ? partsBadge.join('·') : undefined;
}

const activeRowMedianHz = computed<number | undefined>(() => {
  const notes = selectedNotes.value;
  if (!notes.length) return undefined;
  const sorted = notes.map((n) => n.hz).sort((a, b) => a - b);
  return sorted.length % 2
    ? sorted[Math.floor(sorted.length / 2)]
    : Math.sqrt(sorted[sorted.length / 2 - 1] * sorted[sorted.length / 2]);
});

const activeRowPhonationOutOfRange = computed<string | null>(() => {
  const row = activeRow.value;
  const hz = activeRowMedianHz.value;
  if (!row?.phonation || row.phonation === 'modal') return null;
  if (row.phonation === 'falsetto' && !isArrangerPhonationAllowed('falsetto', hz)) {
    return t('studio.arranger.warnFalsettoLow', { hz: hz ? hz.toFixed(0) + ' Hz' : '--', min: ARRANGER_FALSETTO_MIN_HZ });
  }
  if (row.phonation === 'creaky' && !isArrangerPhonationAllowed('creaky', hz)) {
    return t('studio.arranger.warnCreakyHigh', { hz: hz ? hz.toFixed(0) + ' Hz' : '--', max: ARRANGER_CREAKY_MAX_HZ });
  }
  return null;
});

function phonationOptionDisabled(mode: ArrangerPhonationMode): boolean {
  if (active.value.locked) return true;
  return !isArrangerPhonationAllowed(mode, activeRowMedianHz.value);
}

function phonationOptionTitle(mode: ArrangerPhonationMode): string {
  const hz = activeRowMedianHz.value;
  const hzLabel = hz ? t('studio.arranger.currentHzLabel', { hz: hz.toFixed(0) }) : t('studio.arranger.noNoteYet');
  if (mode === 'falsetto' && !isArrangerPhonationAllowed('falsetto', hz)) {
    return t('studio.arranger.falsettoOnlyHigh', { min: ARRANGER_FALSETTO_MIN_HZ, hzLabel });
  }
  if (mode === 'creaky' && !isArrangerPhonationAllowed('creaky', hz)) {
    return t('studio.arranger.creakyOnlyLow', { max: ARRANGER_CREAKY_MAX_HZ, hzLabel });
  }
  const opt = ARRANGER_PHONATION_OPTIONS.value.find((o) => o.id === mode);
  return opt ? t('studio.arranger.setPhonationTitle', { label: opt.label, voqs: opt.voqs }) : '';
}

function setRowPhonation(row: LyricRow, mode: ArrangerPhonationMode) {
  if (active.value.locked) return;
  if (!isArrangerPhonationAllowed(mode, activeRowMedianHz.value)) return;
  editArranger(t('studio.arranger.cmdCharPhonation'), () => {
    row.phonation = mode === 'modal' ? undefined : mode;
    if (mode !== 'modal' && row.phonationBlend === undefined) {
      row.phonationBlend = 80;
    }
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
}

function setRowPhonationBlend(row: LyricRow, blend: number) {
  if (active.value.locked) return;
  const next = Math.max(0, Math.min(100, Math.round(blend)));
  if ((row.phonationBlend ?? 80) === next) return;
  editArranger(t('studio.arranger.cmdCharPhonationBlend'), () => {
    row.phonationBlend = next;
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
}

function setRowLarynxHeight(row: LyricRow, cm: number) {
  if (active.value.locked) return;
  const clamped = Math.max(ARRANGER_LARYNX_HEIGHT_RANGE.min, Math.min(ARRANGER_LARYNX_HEIGHT_RANGE.max, Number(cm.toFixed(1))));
  const normalized = Math.abs(clamped) < 0.05 ? undefined : clamped;
  if (row.larynxHeightCm === normalized) return;
  editArranger(t('studio.arranger.cmdCharLarynx'), () => {
    row.larynxHeightCm = normalized;
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
}

function resetRowPhonation(row: LyricRow) {
  if (active.value.locked || !hasCustomArrangerPhonation(row)) return;
  editArranger(t('studio.arranger.cmdCharResetPhonation'), () => {
    row.phonation = undefined;
    row.phonationBlend = undefined;
    row.larynxHeightCm = undefined;
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
}

watch([zoom, rowHeight, lyricsPanelWidth, activeId], () => {
  void nextTick(() => {
    positionVoicePopup();
    positionPhonationPopup();
  });
});

const pixelsPerBeat = computed(() => 84 * zoom.value);

function timingForPart(part: VoiceDraft) {
  const notes: Array<RollNote & { hz: number; pressurePa: number; vocalIndex: number }> = [];
  const rests: { startSmp: number; endSmp: number }[] = [];
  const issues = new Map<string, string>();
  const rowIndexes = new Map(part.rows.map((row, i) => [row.id, i]));
  const sungIndexes = new Map(voiceRowsFor(part).map((row, i) => [row.id, i]));
  const counts = new Map<string, number>();
  let endSmp = leadingSmp;

  const sorted = [...part.events].sort((a, b) => a.startSmp - b.startSmp || a.midi - b.midi);
  const partVoice = part.interludeInstrument ?? instrument.value;
  let prevEnd = leadingSmp;
  for (const event of sorted) {
    if (event.startSmp - prevEnd >= msToSamples(40)) {
      rests.push({ startSmp: prevEnd, endSmp: event.startSmp });
    }
    const index = event.lyricId ? rowIndexes.get(event.lyricId) : undefined;
    const row = index === undefined ? undefined : part.rows[index];
    const rowId = row?.id ?? event.id;
    const noteIndex = counts.get(rowId) ?? 0;
    counts.set(rowId, noteIndex + 1);
    const dynamic = Math.max(-3, Math.min(3, (event.velocity - 86) / 14));
    const eventVoice = part.instrumentRegions?.find((r) => event.startSmp >= r.startSmp && event.startSmp < r.endSmp)?.instrument ?? partVoice;
    notes.push({
      eventId: event.id,
      rowId,
      rowIndex: index ?? -1,
      noteIndex,
      vocalIndex: sungIndexes.get(rowId) ?? -1,
      char: row?.char ?? '',
      instrumental: !row,
      tremolo: !row && event.tremolo && supportsTremolo(eventVoice) ? true : undefined,
      breath: row?.breath,
      clClosure: row?.clClosure,
      midi: event.midi,
      velocity: event.velocity,
      dynamic,
      pressurePa: DEFAULT_BASE_PRESSURE_PA + DYNAMIC_STEP_PA * dynamic,
      hz: midiHz(event.midi),
      startSmp: event.startSmp,
      endSmp: event.endSmp,
    });
    prevEnd = Math.max(prevEnd, event.endSmp);
    endSmp = Math.max(endSmp, event.endSmp);
  }
  for (const row of part.rows) {
    if (!row.instrumental && !counts.has(row.id)) {
      issues.set(row.id, t('studio.arranger.unpitchedPlaceholder'));
    }
  }
  return { notes, rests, issues, endSmp, gridBeats: undefined as number[] | undefined };
}

function vocalNotesOf(timeline: ReturnType<typeof timingForPart>) {
  return timeline.notes.filter((note) => note.vocalIndex >= 0).map((note) => ({ ...note, rowIdx: note.vocalIndex }));
}

const timing = computed(() => timingForPart(active.value));
const instrumentRegions = computed(() => arrangementInstrumentRegions(
  timing.value.notes,
  active.value.interludeInstrument,
  active.value.instrumentRegions,
));
const rowInstrumentLabels = computed(() => {
  const timeline = timing.value;
  const range = { startSmp: 0, endSmp: timeline.endSmp };
  const byRow = new Map<string, Set<Instrument>>();
  for (const note of timeline.notes) {
    const pieces = arrangementInstrumentPieces(note, range, trackInstrument.value, instrumentRegions.value ?? [], false);
    if (!pieces.length) continue;
    const voices = byRow.get(note.rowId) ?? new Set<Instrument>();
    for (const piece of pieces) voices.add(piece.instrument);
    byRow.set(note.rowId, voices);
  }
  return new Map([...byRow].map(([id, voices]) => [
    id,
    [...voices].map((v) => instrumentOptions.value.find((option) => option.value === v)?.label ?? v).join(' / '),
  ]));
});

function rowDisplayText(row: LyricRow) {
  const label = rowInstrumentLabels.value.get(row.id);
  if (row.instrumental) return label ?? instrumentLabel.value;
  return label ? `${row.char} · ${label}` : row.char;
}

const pxLead = computed(() => (leadingSmp / ((SAMPLE_RATE_HZ * 60) / bpm.value)) * pixelsPerBeat.value);
const vocalRows = computed(() => voiceRowsFor(active.value));
const compiledVocalRows = computed(() =>
  active.value.renderBreath === false
    ? vocalRows.value.filter((row) => !(row.breath || /^br$/iu.test(row.char.trim())))
    : vocalRows.value,
);
const hasInstruments = computed(() => timing.value.notes.some((n) => n.instrumental) || !isVocalTrack.value);
const arrangedNotes = computed(() => vocalNotesOf(timing.value));
const activePitchPins = computed(() => restrictArrangerPitchPins(active.value.pitchPins ?? [], arrangedNotes.value));
const isLyricsDirty = computed(() => active.value.lyrics !== active.value.appliedLyrics);
const selectedNotes = computed(() => timing.value.notes.filter((note) => note.rowId === activeRowId.value));
const canPreviewSyllable = computed(() => Boolean(activeRow.value && !activeRow.value.instrumental && selectedNotes.value.length && !rendering.value));

const playbackRowId = computed(() => {
  const sample = playheadSmp.value;
  if (sample === null) return undefined;
  if (voicePlaybackSource.value || mixState.value) {
    const clip = phonePlan.value;
    const index = clip?.syllable_order.findIndex((id) => {
      const syllable = clip.syllables[id];
      return syllable.start_smp <= sample && sample < syllable.end_smp;
    }) ?? -1;
    if (clip) return index >= 0 ? compiledVocalRows.value[index]?.id : undefined;
  }
  return timing.value.notes.find((note) => note.startSmp <= sample && sample < note.endSmp)?.rowId;
});

const lyricSpans = computed(() => (isLyricsDirty.value ? undefined : lyricRowSpans(active.value.lyrics, active.value.rows)));
const scoreSpans = computed(() => (isScoreDirty.value ? undefined : scoreRowSpans(scoreInput.value, vocalRows.value.map((r) => r.id))));
const playingLyricSpan = computed(() => lyricSpans.value?.get(playbackRowId.value ?? ''));
const playingScoreSpan = computed(() => scoreSpans.value?.get(playbackRowId.value ?? ''));

const rangeNotes = computed(() => timing.value.notes.filter((note) => noteInRange(note, selectedRange.value)));
const phonePlan = computed(() =>
  compilationIssue(true, active.value, timing.value, { allowMissingIpa: true })
    ? undefined
    : compileActiveVoice(clipId.value, targetVoiceId.value, { allowMissingIpaPlaceholder: true }).clip,
);
const rollPhones = computed<RollPhone[]>(() => {
  const clip = phonePlan.value;
  if (!clip) return [];
  return clip.syllable_order.flatMap<RollPhone>((id, rowIndex) => {
    const targetRow = compiledVocalRows.value[rowIndex];
    if (!targetRow) return [];
    const syl = clip.syllables[id];
    if (targetRow.mutedSilence) {
      return [{
        rowId: targetRow.id,
        index: 0,
        ipa: 'sil',
        silent: true,
        startSmp: syl.start_smp,
        endSmp: syl.end_smp,
      }];
    }
    if (!targetRow.breath && !targetRow.ipa.trim()) {
      return [{
        rowId: targetRow.id,
        index: 0,
        ipa: t('studio.arranger.missingPlaceholder'),
        missing: true,
        startSmp: syl.start_smp,
        endSmp: syl.end_smp,
      }];
    }
    return syl.segments.map((phone, index, segments) => ({
      rowId: targetRow.id,
      index,
      ipa: phone.ipa,
      startSmp: phone.start_smp,
      endSmp: phone.end_smp,
      boundary: index ? phoneBoundaryLimits(segments[index - 1], phone) : undefined,
    }));
  });
});

function editPhoneBoundary(rowId: string, index: number, sample: number) {
  const clip = phonePlan.value;
  const rowIndex = compiledVocalRows.value.findIndex((row) => row.id === rowId);
  const row = compiledVocalRows.value[rowIndex];
  const syllable = clip?.syllables[clip.syllable_order[rowIndex]];
  if (!row || !row.ipa.trim() || !syllable?.segments[index] || index <= 0) return;
  const { minSmp, maxSmp } = phoneBoundaryLimits(syllable.segments[index - 1], syllable.segments[index]);
  if (sample < minSmp || sample > maxSmp || sample === syllable.segments[index].start_smp) return;
  const nextBoundaries = buildEditedPhoneBoundaries(row.ipa, syllable.segments, index, sample);
  if (!nextBoundaries) return;
  editArranger(t('studio.arranger.cmdMovePhoneBoundary'), () => {
    row.phoneBoundaries = nextBoundaries;
    activeRowId.value = rowId;
    mirrorPrimaryPartToProjectClip();
  });
}

const activeEffectiveSourceKind = computed<VocalSourceKind>(() =>
  active.value.reconstructedRef && active.value.useReconstructedPose !== false ? 'audio-reconstruct' : 'ipa-synth',
);

function updateTonic(value: SongTonic) {
  if (value === tonic.value) return;
  const plan = planTonicTransposition(parts.value, tonic.value, value);
  if (!plan.ok) {
    store.pushToast(plan.message, 'warning');
    return;
  }
  const activeBefore = timing.value.notes;
  const keepScoreDraft = isScoreDirty.value;
  const committed = editArranger(t('studio.arranger.cmdChangeTonic'), () => {
    for (const part of parts.value) {
      const update = plan.updates.get(part.id);
      if (update) {
        part.events = update.events;
        part.pitchPins = update.pitchPins;
      }
      const formatted = formatEventsAsNotation(part.events, part.rows, value, bpm.value, notation.value, leadingSmp, part.beatMap);
      part.scoreEditor = formatted.full;
      part.appliedScoreEditor = formatted.full;
    }
    tonic.value = value;
    if (!keepScoreDraft) scoreDraft.value = null;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  if (!committed) return;
  if (plan.delta !== 0 && plan.updates.has(active.value.id) && activeBefore.length > 0) {
    roll.value?.revealTransposedNotes(activeBefore, plan.delta);
  } else if (activeBefore.length === 0) {
    void nextTick(() => roll.value?.centerPitch());
  }
  if (voicePopupAnchor.value) {
    void nextTick(positionVoicePopup);
  }
}

function updateBpm(event: Event) {
  const element = event.target as HTMLInputElement;
  const value = element.valueAsNumber;
  if (!Number.isFinite(value) || value < BPM_LIMIT.min || value > BPM_LIMIT.max) {
    element.value = String(bpm.value);
    store.pushToast(t('studio.arranger.toastBpmRange'), 'warning');
    return;
  }
  if (bpm.value === value) return;
  const lockedPart = parts.value.find((p) => p.locked && p.events.length > 0);
  if (lockedPart) {
    element.value = String(bpm.value);
    store.pushToast(t('studio.arranger.toastLockedTempo', { name: lockedPart.name }), 'warning');
    return;
  }
  const factor = bpm.value / value;
  const scale = (sample: number) => leadingSmp + Math.round((sample - leadingSmp) * factor);
  const projectedMax = parts.value.reduce(
    (max, p) => p.events.reduce((m, n) => Math.max(m, scale(n.endSmp)), max),
    leadingSmp,
  );
  if (projectedMax > MAX_ARRANGER_SMP) {
    element.value = String(bpm.value);
    store.pushToast(t('studio.arranger.toastSlowExceeds15Min'), 'warning');
    return;
  }
  const committed = editArranger(t('studio.arranger.cmdChangeTempo'), () => {
    for (const part of parts.value) {
      part.events = part.events.map((n) => {
        const s = Math.max(leadingSmp, scale(n.startSmp));
        return { ...n, startSmp: s, endSmp: Math.max(s + 1, scale(n.endSmp)) };
      });
      if (part.midiControls) part.midiControls = part.midiControls.map((c) => ({ ...c, sample: Math.round(c.sample * factor) }));
      if (part.midiLyrics) part.midiLyrics = part.midiLyrics.map((l) => ({ ...l, sample: Math.round(l.sample * factor) }));
      if (part.beatMap) part.beatMap = part.beatMap.map((t) => ({ ...t, sample: scale(t.sample), samplesPerBeat: t.samplesPerBeat * factor }));
      part.pitchPins = scalePitchPinsByFactor(part.pitchPins, leadingSmp, factor);
      part.instrumentRegions = scaleInstrumentRegionsByFactor(part.instrumentRegions, leadingSmp, factor);
    }
    cursorSmp.value = Math.max(0, scale(cursorSmp.value));
    if (selectedRange.value) {
      const s = Math.max(leadingSmp, scale(selectedRange.value.startSmp));
      selectedRange.value = { startSmp: s, endSmp: Math.max(s + 1, scale(selectedRange.value.endSmp)) };
    }
    bpm.value = value;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  if (!committed) element.value = String(bpm.value);
}

const poseSourceOptions = computed(() => [
  { value: 'ipa-synth', label: t('studio.arranger.poseSource.ipaLabel'), badge: t('studio.arranger.poseSource.ipaBadge') },
  {
    value: 'audio-reconstruct',
    label: t('studio.arranger.poseSource.reconLabel'),
    badge: active.value.reconstructedRef ? t('studio.arranger.poseSource.reconHasRef') : t('studio.arranger.poseSource.reconNoRef'),
    disabled: !active.value.reconstructedRef,
  },
]);

function setPoseSource(kind: string | number) {
  if (!active.value.reconstructedRef || (kind !== 'ipa-synth' && kind !== 'audio-reconstruct')) return;
  updateVoiceControl(active.value, 'useReconstructedPose', kind === 'audio-reconstruct', t('studio.arranger.cmdChangePoseSource'));
}

const targetVoiceId = computed(() => vocalTracks.value.find((track) => track.id === target.value)?.voiceId ?? speakerId.value);

function updateVoiceControl<T extends VoiceDraft | LyricRow, K extends keyof T>(targetObj: T, key: K, value: T[K], label: string) {
  if (targetObj[key] === value) return;
  editArranger(label, () => {
    targetObj[key] = value;
    if (key === 'ipa' && typeof value === 'string' && 'unresolved' in targetObj && value.trim()) {
      (targetObj as LyricRow).unresolved = undefined;
      invalidatePartVoiceCache(active.value);
    }
    mirrorPrimaryPartToProjectClip();
  });
}

const rollExtrasNeededWidth = computed(() => {
  let need = 368; // tool seg + divider + snap + horizontal padding
  if (pencil.value || lyricPencil.value) need += 84;
  if (parts.value.length > 1) need += 162; // reference track
  if (vocalRows.value.length) {
    need += 412; // consonantLead button + equalize button + checked-coda button + optional restore button
  }
  if (activeRow.value?.phoneBoundaries) need += 134;
  return need;
});
const rollCollapseExtras = computed(() => rollToolbarWidth.value < rollExtrasNeededWidth.value);
watch(rollCollapseExtras, (collapsed) => {
  if (!collapsed) rollMoreOpen.value = false;
});

const rangeVocalRowIds = computed<Set<string>>(() => {
  const range = selectedRange.value;
  const clip = phonePlan.value;
  const ids = new Set<string>();
  if (!range || !clip) return ids;
  clip.syllable_order.forEach((sid, idx) => {
    const row = compiledVocalRows.value[idx];
    const syl = clip.syllables[sid];
    if (!row || row.breath || (!row.ipa.trim() && !row.mutedSilence) || !syl) return;
    if (syl.start_smp < range.endSmp && syl.end_smp > range.startSmp) {
      ids.add(row.id);
    }
  });
  return ids;
});

const allEqualizableVocalCount = computed(() =>
  compiledVocalRows.value.filter((row) => !row.breath && !row.mutedSilence && row.ipa.trim()).length,
);

function rowHasExperimentState(row: LyricRow): boolean {
  return Boolean(row.experimentSourceIpa || row.mutedSilence || (row.leadingSilenceMs ?? 0) > 0);
}

/** Restore scope for legacy phoneme-batch experiment edits: selection when present, else whole track. */
const restoreExpTargetIds = computed<Set<string> | undefined>(() =>
  rangeVocalRowIds.value.size > 0 ? rangeVocalRowIds.value : undefined,
);

const restoreExpAvailable = computed(() => {
  const ids = restoreExpTargetIds.value;
  return active.value.rows.some((row) => (!ids || ids.has(row.id)) && rowHasExperimentState(row));
});

function restoreExperimentIpa() {
  if (active.value.locked) return;
  const plan = planRestoreExperimentIpa(active.value.rows, restoreExpTargetIds.value);
  if (!plan.ok || !plan.changedCount) {
    store.pushToast(t('studio.arranger.toastPbatchNoRestore'), 'info', 2200);
    return;
  }
  editArranger(t('studio.arranger.cmdRestoreExpIpa'), () => {
    for (const row of active.value.rows) {
      const patch = plan.patches.get(row.id);
      if (!patch) continue;
      if (patch.ipa !== undefined) row.ipa = patch.ipa;
      if (patch.choices !== undefined) row.choices = patch.choices;
      row.phoneBoundaries = undefined;
      row.predictedPhoneMs = undefined;
      row.leadingSilenceMs = undefined;
      row.mutedSilence = undefined;
      row.experimentSourceIpa = undefined;
    }
    invalidatePartVoiceCache(active.value);
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  rollMoreOpen.value = false;
  store.pushToast(t('studio.arranger.toastPbatchRestored', { count: plan.changedCount }), 'success', 2600);
}

const effectiveEqualizeScope = computed<'range' | 'all'>(() =>
  rangeVocalRowIds.value.size > 0 ? equalizeScope.value : 'all',
);

const targetEqualizeCount = computed(() =>
  effectiveEqualizeScope.value === 'range' ? rangeVocalRowIds.value.size : allEqualizableVocalCount.value,
);

const targetEqualizeHasOverrides = computed(() => {
  const useRange = effectiveEqualizeScope.value === 'range';
  const rangeIds = rangeVocalRowIds.value;
  return compiledVocalRows.value.some((row) => {
    if (row.breath || !row.ipa.trim()) return false;
    if (useRange && !rangeIds.has(row.id)) return false;
    return Boolean(row.phoneBoundaries);
  });
});

function positionEqualizePopover() {
  const trigger = equalizeAnchorEl.value ?? equalizeTriggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const popW = Math.min(316, window.innerWidth - 24);
  const popH = Math.min(window.innerHeight - 24, equalizePopoverRef.value?.getBoundingClientRect().height || 260);
  const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.right - popW));
  const top = rect.bottom + popH + 12 <= window.innerHeight
    ? rect.bottom + 6
    : Math.max(12, rect.top - popH - 6);
  equalizeMenuPos.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

function toggleEqualizeMenu(event?: MouseEvent) {
  const triggerEl = (event?.currentTarget as HTMLElement | null) ?? equalizeTriggerRef.value;
  if (equalizeMenuOpen.value && triggerEl && triggerEl === equalizeAnchorEl.value) {
    equalizeMenuOpen.value = false;
    return;
  }
  equalizeAnchorEl.value = triggerEl;
  equalizeScope.value = rangeVocalRowIds.value.size > 0 ? 'range' : 'all';
  checkedCodaMenuOpen.value = false;
  consLeadMenuOpen.value = false;
  equalizeMenuOpen.value = true;
  void nextTick(() => {
    positionEqualizePopover();
    void nextTick(positionEqualizePopover);
  });
}

const activeCheckedCodaPolicy = computed<CheckedCodaPolicy>(() =>
  cloneCheckedCodaPolicy(active.value.checkedCodaPolicy),
);
const activeCheckedCodaEnabled = computed(() => isCheckedCodaPolicyActive(activeCheckedCodaPolicy.value));
const activeCheckedCodaPreset = computed(() => detectCheckedCodaPreset(activeCheckedCodaPolicy.value));

const checkedCodaBeforeConsonantOptions = computed(() => [
  { value: 'keep' as const, label: t('studio.arranger.coda.actionKeep') },
  { value: 'omit_all' as const, label: t('studio.arranger.coda.consOmitAll') },
  { value: 'omit_selected' as const, label: t('studio.arranger.coda.consOmitSelected') },
]);
const checkedCodaBeforeVowelOptions = computed(() => [
  { value: 'keep' as const, label: t('studio.arranger.coda.actionKeep') },
  { value: 'release' as const, label: t('studio.arranger.coda.vowelRelease') },
  { value: 'omit' as const, label: t('studio.arranger.coda.actionOmit') },
]);
const checkedCodaBeforePauseOptions = computed(() => [
  { value: 'keep' as const, label: t('studio.arranger.coda.actionKeep') },
  { value: 'release' as const, label: t('studio.arranger.coda.pauseRelease') },
  { value: 'omit' as const, label: t('studio.arranger.coda.actionOmit') },
]);

const activeCheckedCodaSummary = computed(() => {
  const rows = compiledVocalRows.value;
  if (!rows.length) {
    return { totalChecked: 0, omitted: 0, released: 0, kept: 0, liaisonGlottalStripped: 0 };
  }
  const notesByRow = new Map<string, { startSmp: number; endSmp: number }>();
  for (const n of arrangedNotes.value) {
    const existing = notesByRow.get(n.rowId);
    if (!existing) {
      notesByRow.set(n.rowId, { startSmp: n.startSmp, endSmp: n.endSmp });
    } else {
      existing.startSmp = Math.min(existing.startSmp, n.startSmp);
      existing.endSmp = Math.max(existing.endSmp, n.endSmp);
    }
  }
  const gapThresholdSmp = msToSamples(95);
  const inputs = rows.map((row, idx) => {
    const isBreath = Boolean(row.breath || /^br$/iu.test(row.char.trim()));
    const isMuted = !isBreath && Boolean(row.mutedSilence);
    const curSpan = notesByRow.get(row.id);
    const nextRow = idx + 1 < rows.length ? rows[idx + 1] : undefined;
    const nextSpan = nextRow ? notesByRow.get(nextRow.id) : undefined;
    const breakAfter = !nextRow || !curSpan || !nextSpan || (nextSpan.startSmp - curSpan.endSmp) >= gapThresholdSmp;
    return {
      phones: isBreath ? ['h'] : isMuted ? ['sil'] : (row.ipa.trim() ? splitIpaToPhonemes(row.ipa) : []),
      ipa: row.ipa,
      language: row.language,
      tone: row.tone,
      phraseEnd: row.phraseEnd,
      breath: isBreath,
      muted: isMuted,
      breakAfter,
    };
  });
  return resolveTrackCheckedCodas(inputs, activeCheckedCodaPolicy.value, {
    readingStandard: effectivePartDictionaryId(active.value),
    trackLanguage: store.project.value.clips[clipId.value]?.source?.lang,
  }).summary;
});

function positionCheckedCodaPopover() {
  const trigger = checkedCodaAnchorEl.value ?? checkedCodaTriggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const popW = Math.min(352, window.innerWidth - 24);
  const popH = Math.min(window.innerHeight - 24, checkedCodaPopoverRef.value?.getBoundingClientRect().height || 420);
  const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.right - popW));
  const top = rect.bottom + popH + 12 <= window.innerHeight
    ? rect.bottom + 6
    : Math.max(12, rect.top - popH - 6);
  checkedCodaMenuPos.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

function toggleCheckedCodaMenu(event?: MouseEvent) {
  const triggerEl = (event?.currentTarget as HTMLElement | null) ?? checkedCodaTriggerRef.value;
  if (checkedCodaMenuOpen.value && triggerEl && triggerEl === checkedCodaAnchorEl.value) {
    checkedCodaMenuOpen.value = false;
    return;
  }
  checkedCodaAnchorEl.value = triggerEl;
  equalizeMenuOpen.value = false;
  consLeadMenuOpen.value = false;
  checkedCodaMenuOpen.value = true;
  void nextTick(() => {
    positionCheckedCodaPopover();
    void nextTick(positionCheckedCodaPopover);
  });
}

function commitCheckedCodaPolicy(next: CheckedCodaPolicy) {
  if (active.value.locked) return;
  const normalized = cloneCheckedCodaPolicy(next);
  const stored = isCheckedCodaPolicyActive(normalized) ? normalized : undefined;
  if (JSON.stringify(active.value.checkedCodaPolicy ?? null) === JSON.stringify(stored ?? null)) return;
  editArranger(t('studio.arranger.cmdCheckedCodaPolicy'), () => {
    active.value.checkedCodaPolicy = stored;
    invalidatePartVoiceCache(active.value);
    mirrorPrimaryPartToProjectClip();
  });
  void nextTick(positionCheckedCodaPopover);
}

function applyCheckedCodaPreset(preset: CheckedCodaPresetId) {
  commitCheckedCodaPolicy(checkedCodaPolicyForPreset(preset));
}

function patchCheckedCodaPolicy(patch: Partial<CheckedCodaPolicy>) {
  commitCheckedCodaPolicy({ ...activeCheckedCodaPolicy.value, ...patch });
}

function patchCheckedCodaConsonantFilter(patch: Partial<CheckedCodaPolicy['consonantFilter']>) {
  const cur = activeCheckedCodaPolicy.value;
  const nextFilter: CheckedCodaPolicy['consonantFilter'] = { ...cur.consonantFilter, ...patch };
  if (patch.homorganicOnly) nextFilter.keepHomorganic = false;
  if (patch.keepHomorganic) nextFilter.homorganicOnly = false;
  commitCheckedCodaPolicy({
    ...cur,
    consonantFilter: nextFilter,
  });
}

const activeConsLeadPolicy = computed<ConsonantLeadPolicy>(() =>
  resolveConsonantLeadPolicy(active.value.consonantLead !== false, active.value.consonantLeadPolicy),
);
const activeConsLeadEnabled = computed(() => isConsonantLeadPolicyEnabled(activeConsLeadPolicy.value));
const activeConsLeadPreset = computed(() => detectConsonantLeadPreset(activeConsLeadPolicy.value));

const activeConsLeadButtonLabel = computed(() => {
  const preset = activeConsLeadPreset.value;
  if (preset === 'off') return t('studio.arranger.ui.consLeadOff');
  if (preset === 'voiceless_voiced_stops') return t('studio.arranger.ui.consLeadVoicedStops');
  if (preset === 'all_consonants') return t('studio.arranger.ui.consLeadAll');
  if (preset === 'custom') return t('studio.arranger.ui.consLeadCustom');
  return t('studio.arranger.ui.consLead');
});

const activeConsLeadSummary = computed(() => {
  const rows = compiledVocalRows.value;
  if (!rows.length) {
    return { totalWithOnset: 0, preBeatSyllables: 0, onBeatSyllables: 0, preBeatSegments: 0 };
  }
  const inputs = rows.map((row) => {
    const isBreath = Boolean(row.breath || /^br$/iu.test(row.char.trim()));
    const isMuted = !isBreath && Boolean(row.mutedSilence);
    return {
      phones: isBreath ? ['h'] : isMuted ? ['sil'] : (row.ipa.trim() ? splitIpaToPhonemes(row.ipa) : []),
      breath: isBreath,
      muted: isMuted,
    };
  });
  return summarizeTrackConsonantLead(inputs, activeConsLeadPolicy.value);
});

function positionConsLeadPopover() {
  const trigger = consLeadAnchorEl.value ?? consLeadTriggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const popW = Math.min(368, window.innerWidth - 24);
  const popH = Math.min(window.innerHeight - 24, consLeadPopoverRef.value?.getBoundingClientRect().height || 430);
  const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.right - popW));
  const top = rect.bottom + popH + 12 <= window.innerHeight
    ? rect.bottom + 6
    : Math.max(12, rect.top - popH - 6);
  consLeadMenuPos.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

function toggleConsLeadMenu(event?: MouseEvent) {
  const triggerEl = (event?.currentTarget as HTMLElement | null) ?? consLeadTriggerRef.value;
  if (consLeadMenuOpen.value && triggerEl && triggerEl === consLeadAnchorEl.value) {
    consLeadMenuOpen.value = false;
    return;
  }
  consLeadAnchorEl.value = triggerEl;
  equalizeMenuOpen.value = false;
  checkedCodaMenuOpen.value = false;
  consLeadMenuOpen.value = true;
  void nextTick(() => {
    positionConsLeadPopover();
    void nextTick(positionConsLeadPopover);
  });
}

function commitConsLeadPolicy(next: ConsonantLeadPolicy) {
  if (active.value.locked) return;
  const normalized = cloneConsonantLeadPolicy(next);
  const enabled = isConsonantLeadPolicyEnabled(normalized);
  const preset = detectConsonantLeadPreset(normalized);
  const nextLeadFlag = enabled;
  const nextStoredPolicy = !enabled || preset === 'voiceless' ? undefined : normalized;
  const curLeadFlag = active.value.consonantLead !== false;
  if (
    curLeadFlag === nextLeadFlag
    && JSON.stringify(active.value.consonantLeadPolicy ?? null) === JSON.stringify(nextStoredPolicy ?? null)
  ) {
    return;
  }
  editArranger(t('studio.arranger.cmdConsLeadPolicy'), () => {
    active.value.consonantLead = nextLeadFlag;
    active.value.consonantLeadPolicy = nextStoredPolicy;
    invalidatePartVoiceCache(active.value);
    mirrorPrimaryPartToProjectClip();
  });
  void nextTick(positionConsLeadPopover);
}

function applyConsLeadPreset(preset: ConsonantLeadPresetId) {
  commitConsLeadPolicy(consonantLeadPolicyForPreset(preset));
}

function patchConsLeadPolicy(patch: Partial<ConsonantLeadPolicy>) {
  commitConsLeadPolicy({ ...activeConsLeadPolicy.value, ...patch });
}

function applyEqualizePhoneDurations() {
  if (active.value.locked) return;
  const clip = phonePlan.value;
  if (!clip) {
    store.pushToast(t('studio.arranger.toastNoEqualizeSyllables'), 'warning');
    return;
  }
  const useRange = effectiveEqualizeScope.value === 'range';
  const rangeIds = rangeVocalRowIds.value;
  const opts: EqualizePhoneExcludeOptions = { ...equalizeExclude.value };
  const updates: Array<{ row: LyricRow; boundaries: NonNullable<LyricRow['phoneBoundaries']> }> = [];

  clip.syllable_order.forEach((sid, idx) => {
    const row = compiledVocalRows.value[idx];
    const syl = clip.syllables[sid];
    if (!row || row.breath || !row.ipa.trim() || !syl) return;
    if (useRange && !rangeIds.has(row.id)) return;
    const res = equalizeSyllableSegments(row.ipa, syl.segments, opts, minPhoneSmp);
    if (res) {
      updates.push({ row, boundaries: res.boundaries });
    }
  });

  if (!updates.length) {
    store.pushToast(t('studio.arranger.toastNoEqualizeMulti'), 'info', 2600);
    return;
  }

  editArranger(t('studio.arranger.cmdEqualizePhones'), () => {
    for (const item of updates) {
      item.row.phoneBoundaries = item.boundaries;
    }
    mirrorPrimaryPartToProjectClip();
  });
  equalizeMenuOpen.value = false;
  rollMoreOpen.value = false;

  const excludedNames: string[] = [];
  if (opts.excludeStops) excludedNames.push(t('studio.arranger.classStop'));
  if (opts.excludeFricatives) excludedNames.push(t('studio.arranger.classFricative'));
  if (opts.excludeAffricates) excludedNames.push(t('studio.arranger.classAffricate'));
  const scopeDesc = useRange ? t('studio.arranger.scopeRange') : t('studio.arranger.scopeTrack');
  const exclDesc = excludedNames.length ? t('studio.arranger.exclKeep', { classes: excludedNames.join(', ') }) : t('studio.arranger.exclAllEqual');
  store.pushToast(t('studio.arranger.toastEqualized', { scope: scopeDesc, count: updates.length, desc: exclDesc }), 'success', 2400);
}

function resetEqualizePhoneDurations() {
  if (active.value.locked) return;
  const useRange = effectiveEqualizeScope.value === 'range';
  const rangeIds = rangeVocalRowIds.value;
  const targets = compiledVocalRows.value.filter((row) => {
    if (row.breath || !row.ipa.trim() || !row.phoneBoundaries) return false;
    if (useRange && !rangeIds.has(row.id)) return false;
    return true;
  });
  if (!targets.length) return;
  editArranger(t('studio.arranger.cmdResetPhoneDur'), () => {
    for (const row of targets) {
      row.phoneBoundaries = undefined;
    }
    mirrorPrimaryPartToProjectClip();
  });
  equalizeMenuOpen.value = false;
  rollMoreOpen.value = false;
  store.pushToast(t('studio.arranger.toastResetPhoneDur', { scope: useRange ? t('studio.arranger.scopeRange') : t('studio.arranger.scopeTrack'), count: targets.length }), 'info', 2000);
}

function applyPitchStroke(points: F0PinPoint[]) {
  const result = drawArrangerPitch(active.value.pitchPins ?? [], points, arrangedNotes.value);
  if (!result.ok) {
    store.pushToast(result.error.hint, 'warning');
    return;
  }
  editArranger(t('studio.arranger.cmdDrawF0'), () => {
    showF0Overlay.value = true;
    active.value.pitchPins = result.value;
    mirrorPrimaryPartToProjectClip();
  });
}

function erasePitchStroke(startSmp: number, endSmp: number) {
  const pins = active.value.pitchPins ?? [];
  if (!pins.some((pin) => pin.start_smp < endSmp && pin.end_smp > startSmp)) return;
  editArranger(t('studio.arranger.cmdEraseF0'), () => {
    active.value.pitchPins = eraseArrangerPitch(pins, startSmp, endSmp);
    mirrorPrimaryPartToProjectClip();
  });
}

function effectivePartSpeakerRefId(part: VoiceDraft): string {
  return part.speakerReferenceId ?? speakerReferenceId.value;
}

function invalidatePartVoiceCache(part: VoiceDraft) {
  const key = voiceRenderKey(part);
  const prev = voiceJobs.get(key);
  if (prev) {
    prev.controller.abort();
    voiceJobs.delete(key);
  }
  for (const k of [...syllableAudio.keys()]) {
    if (k.startsWith(`${key}/`)) syllableAudio.delete(k);
  }
  if (active.value === part) renderedVoice.value = undefined;
}

watch(localModelsRevision, () => {
  stopVoicePreview(true);
  stopMixPreview();
  for (const job of voiceJobs.values()) job.controller.abort();
  voiceJobs.clear();
  syllableAudio.clear();
  renderedVoice.value = undefined;
});

function setPartSpeakerRef(part: VoiceDraft, nextId: string) {
  if (part.locked) return;
  if (effectivePartSpeakerRefId(part) === nextId && part.speakerReferenceId === nextId) return;
  editArranger(t('studio.arranger.cmdSwitchSpeaker'), () => {
    part.speakerReferenceId = nextId;
    invalidatePartVoiceCache(part);
    stopVoicePreview();
    stopMixPreview();
  });
  store.pushToast(
    t('studio.arranger.toastSwitchedSpeaker', { track: part.name, speaker: speakerReferenceLabelById(nextId) }),
    'info',
    2400,
  );
}

function renderSignature(part = active.value) {
  const speaker = targetVoiceId.value;
  const useRecon = Boolean(part.reconstructedRef && part.useReconstructedPose !== false);
  return JSON.stringify([
    part.id,
    part.appliedLyrics,
    part.events,
    part.rows,
    part.dampingRate ?? PORTAMENTO_RATE.initial,
    part.vibratoCents,
    part.flutter,
    part.shimmer,
    part.consonantLead,
    part.consonantLeadPolicy,
    part.checkedCodaPolicy,
    part.pitchPins,
    tonic.value,
    bpm.value,
    effectivePartDictionaryId(part),
    useRecon,
    part.reconstructedRef?.label ?? '',
    part.reconstructedRef?.m27RowsPa.length ?? 0,
    activeUserLexiconBook.value.id,
    part.rows.map((r) => {
      const ctx = resolveRowLexiconContext({ language: r.language }, effectivePartDictionaryId(part));
      return lookupUserLexiconReading({ ...r, word: r.char }, ctx.standard, ctx.bookId, ctx.bypassPrefGate)?.updatedAt;
    }),
    dictionaryPrefs.value,
    store.project.value.voices[speaker],
    voiceRenderMode.value,
    voiceRenderMode.value === 'neural' ? effectivePartSpeakerRefId(part) : null,
    voiceRenderMode.value === 'neural' ? speakerReferenceRevision.value : 0,
    localModelsRevision.value,
    useRecon ? null : textPoseSource.value,
    ipaPoseSetRevision.value,
    synthesisGainMode.value,
    store.computeDevice.value,
    store.currentGlottisParams.value.f0_hz,
    store.currentTractParams.value,
    store.currentTractExtras.value.lip_width,
    store.currentTractExtras.value.larynx_height,
  ]);
}

const synthF0Overlay = computed<{ points: SynthF0Point[]; kind: 'actual' | 'preview' }>(() => {
  if (!showF0Overlay.value || !arrangedNotes.value.length) {
    return { points: [], kind: 'preview' };
  }
  const rendered = renderedVoice.value;
  if (rendered && rendered.signature === renderSignature() && rendered.actualF0Points?.length) {
    return { points: rendered.actualF0Points, kind: 'actual' };
  }
  const reference = store.project.value.voices[targetVoiceId.value]?.f0_ref_hz ?? 165;
  const evaluated = evalF0({
    spans: arrangementPitchTargets(arrangedNotes.value, reference, dampingRate.value),
    total_smp: timing.value.endSmp,
    f_ref_hz: reference,
    vibrato: { enabled: active.value.vibratoCents !== 0, depth_cents: active.value.vibratoCents ?? 25 },
    vibratoRegions: phonePlan.value?.syllable_order.flatMap((id) => {
      const syllable = phonePlan.value!.syllables[id];
      const config = syllable.overrides.vibrato;
      return config
        ? [{
          start_smp: syllable.segments[syllable.nucleus_index]?.start_smp ?? syllable.start_smp,
          end_smp: syllable.end_smp,
          config,
        }]
        : [];
    }),
    context: 'singing',
    ...arrangementPitchOptions(activePitchPins.value),
  });
  if (!evaluated.ok) return { points: [], kind: 'preview' };
  const points = evaluated.value.times_smp.map((t_smp, index) => ({
    t_smp,
    f0_hz: evaluated.value.voiced_mask[index] ? evaluated.value.f0_hz[index] : 0,
  }));
  return { points, kind: 'preview' };
});

function compilationIssue(
  forVoice: boolean,
  part = active.value,
  timeline = timing.value,
  opts?: { allowMissingIpa?: boolean },
): string | undefined {
  if (part.lyrics !== part.appliedLyrics) return t('studio.arranger.readyNeedParse');
  if (part === active.value && isScoreDirty.value) return t('studio.arranger.readyScoreDirty');
  if (!part.events.length) return t('studio.arranger.readyNoNotes');
  if (forVoice) {
    const sung = timeline.notes.filter((note) => !note.instrumental);
    if (!sung.length) return t('studio.arranger.readyNoBoundLyrics');
    if (!opts?.allowMissingIpa) {
      const missingSummary = collectMissingIpaSummary(voiceRowsFor(part));
      if (missingSummary.occurrences.length > 0) {
        return t('studio.arranger.readyMissingIpa', { count: missingSummary.occurrences.length, preview: formatMissingCharsPreview(missingSummary.groups) });
      }
    }
    if (sung.some((note, i) => i > 0 && (note.startSmp < sung[i - 1].endSmp || note.rowIndex < sung[i - 1].rowIndex))) {
      return t('studio.arranger.readyOrderConflict');
    }
    if (sung.some((note) => !isValidF0Hz(note.hz))) {
      return t('studio.arranger.readyInvalidF0');
    }
  }
  return undefined;
}

const activeBoundRowIds = computed(() =>
  new Set(active.value.events.map((e) => e.lyricId).filter((id): id is string => Boolean(id))),
);
const activeMissingSummary = computed(() => collectMissingIpaSummary(active.value.rows, activeBoundRowIds.value));

const missingModalOpen = ref(false);
const missingModalSelectedChar = ref('');
const missingModalSelectedRowId = ref<string | null>(null);
const missingHomophoneInput = ref('');
const missingHomophoneLoading = ref(false);
const missingHomophoneResult = ref<HomophoneLookupResult | null>(null);
const missingIpaInput = ref('');
const missingIpaFromHomophone = ref(false);
const missingApplyAllSameChar = ref(true);
const missingSaveToLexicon = ref(false);
let missingHomophoneRequest = 0;
let missingHomophoneTimer = 0;

const selectedMissingGroup = computed(() => {
  const groups = activeMissingSummary.value.groups;
  if (!groups.length) return undefined;
  return groups.find((g) => g.char === missingModalSelectedChar.value) ?? groups[0];
});

const selectedMissingRow = computed(() => {
  const group = selectedMissingGroup.value;
  if (!group) return undefined;
  const occ =
    group.occurrences.find((o) => o.rowId === missingModalSelectedRowId.value)
    ?? group.occurrences[0];
  return occ ? active.value.rows.find((r) => r.id === occ.rowId) : undefined;
});

const missingModalPhonesPreview = computed(() => {
  const clean = missingIpaInput.value.trim().replace(/^[\[［]|[\]］]$/gu, '').trim();
  return clean ? splitIpaToPhonemes(clean) : [];
});

function locateAdjacentMissing(delta: 1 | -1) {
  const list = activeMissingSummary.value.occurrences;
  if (!list.length) return;
  const curIdx = list.findIndex((o) => o.rowId === activeRowId.value);
  const nextIdx =
    curIdx < 0
      ? (delta > 0 ? 0 : list.length - 1)
      : (curIdx + delta + list.length) % list.length;
  locateRow(list[nextIdx].rowId);
}

function selectMissingCharGroup(char: string, preferredRowId?: string) {
  const group = activeMissingSummary.value.groups.find((g) => g.char === char) ?? activeMissingSummary.value.groups[0];
  if (!group) {
    missingModalSelectedChar.value = '';
    missingModalSelectedRowId.value = null;
    return;
  }
  missingModalSelectedChar.value = group.char;
  const occ =
    (preferredRowId ? group.occurrences.find((o) => o.rowId === preferredRowId) : undefined)
    ?? group.occurrences[0];
  missingModalSelectedRowId.value = occ?.rowId ?? null;
  missingHomophoneInput.value = '';
  missingHomophoneResult.value = null;
  missingIpaInput.value = '';
  missingIpaFromHomophone.value = false;
  if (occ) locateRow(occ.rowId);
}

function openMissingIpaModal(part: VoiceDraft = active.value, targetRowId?: string) {
  const switched = part !== active.value;
  if (switched) selectPart(part);
  const runOpen = () => {
    const summary = activeMissingSummary.value;
    if (!summary.occurrences.length) {
      store.pushToast(t('studio.arranger.toastAllHaveIpa'), 'success', 1800);
      return;
    }
    const target =
      (targetRowId ? summary.occurrences.find((o) => o.rowId === targetRowId) : undefined)
      ?? summary.boundOccurrences[0]
      ?? summary.occurrences[0];
    missingModalOpen.value = true;
    selectMissingCharGroup(target.char, target.rowId);
  };
  if (switched) void nextTick(runOpen);
  else runOpen();
}

function promptMissingIpaForPart(part: VoiceDraft): boolean {
  const summary = collectMissingIpaSummary(voiceRowsFor(part));
  if (!summary.occurrences.length) return false;
  const first = summary.occurrences[0];
  store.pushToast(
    t('studio.arranger.toastMissingBeforeSynth', { name: part.name, count: summary.occurrences.length, preview: formatMissingCharsPreview(summary.groups) }),
    'warning',
    3600,
  );
  openMissingIpaModal(part, first.rowId);
  return true;
}

async function runHomophoneLookup(rawInput = missingHomophoneInput.value) {
  const reqId = ++missingHomophoneRequest;
  const compact = rawInput.replace(/\s+/gu, '').trim();
  if (!compact) {
    missingHomophoneLoading.value = false;
    missingHomophoneResult.value = null;
    return;
  }
  missingHomophoneLoading.value = true;
  try {
    const res = await lookupHomophoneReadingsInDictionary(rawInput, activeDictionaryId.value, {
      speaker: voice.value?.speaker ?? 'JD2',
      primaryLang: active.value.primaryLang,
      secondaryLang: active.value.secondaryLang,
    });
    if (!alive || reqId !== missingHomophoneRequest) return;
    missingHomophoneResult.value = res;
    if (res.ok && res.readings.length && (!missingIpaInput.value.trim() || missingIpaFromHomophone.value)) {
      missingIpaInput.value = res.readings[0];
      missingIpaFromHomophone.value = true;
    }
  } finally {
    if (reqId === missingHomophoneRequest) missingHomophoneLoading.value = false;
  }
}

watch(missingHomophoneInput, (val) => {
  window.clearTimeout(missingHomophoneTimer);
  if (!val.trim()) {
    missingHomophoneRequest++;
    missingHomophoneLoading.value = false;
    missingHomophoneResult.value = null;
    return;
  }
  missingHomophoneTimer = window.setTimeout(() => {
    void runHomophoneLookup(val);
  }, 120);
});

watch(missingIpaInput, (val) => {
  const currentFirst = missingHomophoneResult.value?.readings[0];
  if (!val.trim() || (currentFirst && val.trim() !== currentFirst)) {
    missingIpaFromHomophone.value = false;
  }
});

function pickHomophoneReading(ipa: string) {
  missingIpaInput.value = ipa;
  missingIpaFromHomophone.value = false;
}

function confirmMissingIpaFix() {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastLockedIpaEdit'), 'warning');
    return;
  }
  const row = selectedMissingRow.value;
  if (!row) return;
  const res = applyMissingIpaFix(active.value.rows, row.id, missingIpaInput.value, {
    applyAllSameChar: missingApplyAllSameChar.value,
  });
  if (!res.ok) {
    store.pushToast(res.error, 'warning');
    return;
  }
  const updatedCount = res.updatedIds.length;
  editArranger(t('studio.arranger.cmdFillMissingIpa'), () => {
    active.value.rows = res.rows;
    invalidatePartVoiceCache(active.value);
    mirrorPrimaryPartToProjectClip();
  });
  if (missingSaveToLexicon.value) {
    const savedRow = active.value.rows.find((r) => r.id === row.id);
    if (savedRow) saveRowToUserLexicon(savedRow);
  }
  const remaining = activeMissingSummary.value.groups;
  if (!remaining.length) {
    missingModalOpen.value = false;
    store.pushToast(
      t('studio.arranger.toastFilledMissingAllDone', { char: row.char, ipa: res.ipa, count: updatedCount }),
      'success',
      2800,
    );
    locateRow(row.id);
  } else {
    store.pushToast(
      t('studio.arranger.toastFilledMissingRemain', { char: row.char, ipa: res.ipa, count: updatedCount, remain: activeMissingSummary.value.occurrences.length }),
      'success',
      2200,
    );
    selectMissingCharGroup(remaining[0].char, remaining[0].occurrences[0]?.rowId);
  }
}

function jumpToTableForSelectedMissing() {
  const row = selectedMissingRow.value;
  missingModalOpen.value = false;
  if (row) {
    void nextTick(() => locateRow(row.id, true));
  }
}

function buildScoreMidi() {
  const included = parts.value.filter(includedInMix);
  const tracks: ScoreMidiTrack[] = [];
  let map: BeatChange[] | undefined;
  let meters: MeterChange[] | undefined;
  for (const part of included) {
    const timeline = timingForPart(part);
    if (part.lyrics !== part.appliedLyrics || (part === active.value && isScoreDirty.value)) {
      throw new Error(t('studio.arranger.errUnappliedChanges', { name: part.name }));
    }
    if (!timeline.notes.length) continue;
    map ??= part.beatMap;
    meters ??= part.meters ?? [{ beat: 0, numerator: part.beatsPerMeasure ?? 4, denominator: 4 }];
    const lyrics = timeline.notes.filter((n) => !n.instrumental && !n.noteIndex).map((n) => ({ sample: n.startSmp, text: n.char }));
    tracks.push({
      name: part.midiTrackName ?? part.name,
      channel: part.midiSource?.channel,
      program: part.midiProgram ?? part.midiSource?.program ?? instrumentPrograms[part.interludeInstrument ?? 'piano'],
      controls: part.midiControls?.map((c) => ({ ...c, sample: c.sample + leadingSmp })),
      notes: timeline.notes.map((n) => ({ ...n, velocity: n.velocity ?? dynamicToVelocity(n.dynamic) })),
      lyrics: lyrics.length ? lyrics : part.midiLyrics?.map((l) => ({ ...l, sample: l.sample + leadingSmp })),
    });
  }
  const bytes = exportMidiScore(
    tracks,
    map?.length ? map : [{ beat: 0, sample: leadingSmp, samplesPerBeat: (60 * SAMPLE_RATE_HZ) / bpm.value }],
    meters ?? [{ beat: 0, numerator: 4, denominator: 4 }],
  );
  return new Blob([bytes], { type: 'audio/midi' });
}

function collectSingingExportData() {
  const included = parts.value.filter(includedInMix);
  const tracks: SingingExportTrack[] = [];
  let map: BeatChange[] | undefined;
  let meters: MeterChange[] | undefined;
  for (const part of included) {
    const timeline = timingForPart(part);
    if (part.lyrics !== part.appliedLyrics || (part === active.value && isScoreDirty.value)) {
      throw new Error(t('studio.arranger.errUnappliedChanges', { name: part.name }));
    }
    if (!timeline.notes.length) continue;
    map ??= part.beatMap;
    meters ??= part.meters ?? [{ beat: 0, numerator: part.beatsPerMeasure ?? 4, denominator: 4 }];
    const eventById = new Map(part.events.map((ev) => [ev.id, ev]));
    tracks.push({
      name: part.midiTrackName ?? part.name,
      muted: part.muted,
      solo: part.solo,
      gain: part.gain,
      primaryLang: part.primaryLang,
      notes: timeline.notes.map((n) => {
        const ev = n.eventId ? eventById.get(n.eventId) : undefined;
        const row = n.rowIndex >= 0 ? part.rows[n.rowIndex] : undefined;
        const continuation = !n.instrumental && n.noteIndex > 0;
        return {
          midi: n.midi,
          startSmp: n.startSmp,
          endSmp: n.endSmp,
          velocity: n.velocity ?? dynamicToVelocity(n.dynamic),
          lyric: n.instrumental ? '' : (continuation ? '-' : n.char),
          ipa: row?.ipa,
          language: row?.language,
          sourcePhones: ev?.sourcePhones,
          sourceAlphabet: ev?.sourceAlphabet,
          continuation,
          instrumental: n.instrumental,
          breath: row?.breath,
          clClosure: row?.clClosure,
        };
      }),
    });
  }
  return {
    tracks,
    beatMap: map?.length ? map : [{ beat: 0, sample: leadingSmp, samplesPerBeat: (60 * SAMPLE_RATE_HZ) / bpm.value }],
    meters: meters ?? [{ beat: 0, numerator: 4, denominator: 4 }],
  };
}

function buildScoreVsqx() {
  const { tracks, beatMap, meters } = collectSingingExportData();
  const xml = exportVsqxProject(tracks, beatMap, meters, store.project.value.name || 'VoxFigura');
  return new Blob([xml], { type: 'application/xml;charset=utf-8' });
}

function buildScoreSvp() {
  const { tracks, beatMap, meters } = collectSingingExportData();
  const json = exportSvpProject(tracks, beatMap, meters, store.project.value.name || 'VoxFigura');
  return new Blob([json], { type: 'application/json;charset=utf-8' });
}

async function renderSoloVoice(format: AudioFormat, signal: AbortSignal) {
  const part = active.value;
  const issue = compilationIssue(true, part, timing.value);
  if (issue) throw new Error(issue);
  const rendered = await awaitVoiceRender(part, timing.value, targetVoiceId.value, signal);
  signal.throwIfAborted();
  if (!rendered) throw new Error(t('studio.arranger.errVocalIncomplete'));
  try {
    const autoGain = synthesisGainMode.value === 'peak' ? voicePlaybackGain(rendered.audio) : 1;
    const gainAdjusted = scaleAudioBufferCopy(rendered.audio, clampGain(part.gain, 1) * autoGain, true);
    return await encodeArrangement([{ name: part.name, audio: gainAdjusted }], format, false, signal);
  } catch (error) {
    if (isMemoryAllocationError(error)) throw new Error(t('studio.arranger.errMemoryBudget'));
    throw error;
  }
}

function openArrangerExport(): void {
  flushProjectArrangementPersist();
  const preview = voiceJobs.get(voiceRenderKey(active.value))?.ready;
  const rendered = preview?.signature === renderSignature() ? preview : undefined;
  const clip = rendered?.clip ?? (compilationIssue(true) ? undefined : compileActiveVoice(clipId.value, targetVoiceId.value).clip);
  store.openExportModal('research', {
    clip,
    originalGrid: active.value.sourceTextGrid,
    audio: rendered?.audio,
    exportMidi: buildScoreMidi,
    exportVsqx: buildScoreVsqx,
    exportSvp: buildScoreSvp,
    renderVoice: clip ? renderSoloVoice : undefined,
    renderAudio: exportArrangementAudio,
  });
}

const instrumentPlaying = ref(false);
const instrumentPreparing = ref(false);
const stageSendStatus = ref('');
const sendProgress = ref<ArrangerSendProgressState | null>(null);
const mixState = ref<'rendering' | 'starting' | 'playing'>();
const mixMode = ref<'all' | 'vocals'>('all');
const mixPrepLabel = ref('');
const mixRangeActive = ref(false);
const mixEndSmp = ref(0);
const hasEnabledVocalTracks = computed(() => parts.value.some((part) => includedInMix(part) && voiceRowsFor(part).length > 0));
const rangeHasEnabledTracks = computed(() => {
  const range = selectedRange.value;
  if (!range) return false;
  return parts.value.filter(includedInMix).some((part) => {
    const timeline = part === active.value ? timing.value : trackTimelines.value.get(part.id);
    return Boolean(timeline?.notes.some((n) => n.endSmp > range.startSmp && n.startSmp < range.endSmp));
  });
});
const rangeHasEnabledVocals = computed(() => {
  const range = selectedRange.value;
  if (!range) return false;
  return parts.value.filter((part) => includedInMix(part) && voiceRowsFor(part).length > 0).some((part) => {
    const timeline = part === active.value ? timing.value : trackTimelines.value.get(part.id);
    return Boolean(timeline?.notes.some((n) => !n.instrumental && n.endSmp > range.startSmp && n.startSmp < range.endSmp));
  });
});
const pressedMidi = ref<number | null>(null);
const playheadSmp = ref<number | null>(null);
let cancelInstrument: (() => void) | undefined;
let noteGlowTimeout = 0;
let instrumentGeneration = 0;
let playingInstrumentRange = false;
let mixRequest: AbortController | undefined;
let cancelMix: (() => void) | undefined;
let mixStartSmp = 0;

const sendableTracks = computed(() => parts.value.filter((part) => {
  if (!includedInMix(part)) return false;
  return !compilationIssue(voiceRowsFor(part).length > 0, part, trackTimelines.value.get(part.id));
}));

function collectArrangementRenderTracks(selected: VoiceDraft[]) {
  const tracks = selected.map((part) => {
    const timeline = timingForPart(part);
    const hasVoice = voiceRowsFor(part).length > 0;
    const error = compilationIssue(hasVoice, part, timeline);
    if (error) throw new Error(`${part.name} · ${error}`);
    const timbre = part.interludeInstrument ?? instrument.value;
    const range = { startSmp: 0, endSmp: timeline.endSmp };
    const cues = arrangementInstrumentCues(
      timeline.notes,
      range,
      timbre,
      arrangementInstrumentRegions(timeline.notes, part.interludeInstrument, part.instrumentRegions),
      false,
    );
    const gain = Math.max(0, Math.min(2, part.gain ?? 1));
    return { part, timeline, voice: hasVoice, timbre, range, cues, gain };
  });
  if (!tracks.length) throw new Error(t('studio.arranger.toastNoActiveAnyShort'));

  const voices = tracks.filter((tr) => tr.voice).length;
  const instCount = tracks.filter((tr) => tr.cues.length).length;
  const instrumentGainBase = (voices ? 0.48 : 1) / Math.sqrt(Math.max(1, instCount));
  const samples = tracks.reduce((max, tr) => Math.max(max, tr.timeline.endSmp), 0) + Math.ceil(1.35 * SAMPLE_RATE_HZ);
  return { tracks, voices, instrumentGainBase, samples };
}

interface TrackRenderProgressUpdate {
  fraction: number;
  phase: 'voice' | 'instrument' | 'mix';
  voiceProgress?: ArrangementSynthProgress;
}

async function renderSingleArrangementTrack(
  track: ReturnType<typeof collectArrangementRenderTracks>['tracks'][number],
  samples: number,
  voices: number,
  instrumentGainBase: number,
  signal: AbortSignal,
  onProgress?: (update: TrackRenderProgressUpdate) => void,
) {
  signal.throwIfAborted();
  const inputs: MixInput[] = [];
  let renderedVoiceTrack: RenderedVoice | undefined;
  const hasVoice = track.voice;
  const hasInst = track.cues.length > 0;
  const voiceWeight = hasVoice ? (hasInst ? 0.72 : 0.94) : 0;
  const instWeight = hasInst ? (hasVoice ? 0.22 : 0.94) : 0;
  if (hasVoice) {
    onProgress?.({ fraction: 0, phase: 'voice' });
    const rendered = await awaitVoiceRender(
      track.part,
      track.timeline,
      targetVoiceId.value,
      signal,
      (vp) => {
        const frac = vp.totalWindows > 0 ? vp.completedWindows / vp.totalWindows : 0;
        onProgress?.({ fraction: voiceWeight * Math.max(0, Math.min(1, frac)), phase: 'voice', voiceProgress: vp });
      },
    );
    if (!rendered) throw new Error(t('studio.arranger.errTrackVocalIncomplete', { name: track.part.name }));
    renderedVoiceTrack = rendered;
    inputs.push({
      audio: rendered.audio,
      startSmp: rendered.clip.start_smp,
      gain: ((synthesisGainMode.value === 'peak' ? voicePlaybackGain(rendered.audio) : 1) / Math.sqrt(voices)) * track.gain,
    });
    onProgress?.({ fraction: voiceWeight, phase: 'voice' });
  }
  if (hasInst) {
    onProgress?.({ fraction: voiceWeight, phase: 'instrument' });
    const lastCueEndSmp = track.cues.reduce(
      (max, cue) => Math.max(max, Math.ceil((cue.at + cue.duration) * SAMPLE_RATE_HZ)),
      0,
    );
    const instSamples = Math.max(1, Math.min(samples, lastCueEndSmp + Math.ceil(4.5 * SAMPLE_RATE_HZ)));
    inputs.push({
      audio: await renderInstrumentTimeline(
        track.timbre,
        track.cues,
        instSamples,
        SAMPLE_RATE_HZ,
        signal,
        (frac) => {
          onProgress?.({ fraction: voiceWeight + instWeight * Math.max(0, Math.min(1, frac)), phase: 'instrument' });
        },
      ),
      gain: instrumentGainBase * track.gain,
      mutable: true,
    });
  }
  onProgress?.({ fraction: voiceWeight + instWeight, phase: 'mix' });
  const stem = await prepareTrackStem(track.part.name, inputs, signal);
  onProgress?.({ fraction: 1, phase: 'mix' });
  return { stem, partId: track.part.id, voice: renderedVoiceTrack };
}

async function renderArrangementStems(
  signal: AbortSignal,
  selected = parts.value.filter(includedInMix),
  onTrackEvent?: (event: {
    index: number;
    total: number;
    track: ReturnType<typeof collectArrangementRenderTracks>['tracks'][number];
    update: TrackRenderProgressUpdate;
  }) => void,
) {
  try {
    const { tracks, voices, instrumentGainBase, samples } = collectArrangementRenderTracks(selected);
    const stems: (AudioStem & { partId: string; voice?: RenderedVoice })[] = [];
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const { stem, partId, voice } = await renderSingleArrangementTrack(
        track,
        samples,
        voices,
        instrumentGainBase,
        signal,
        (update) => onTrackEvent?.({ index: i, total: tracks.length, track, update }),
      );
      const audio = preparedStemToAudioBuffer(stem, Math.max(samples, stem.endSmp));
      stems.push({ name: track.part.name, partId, voice, audio });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return stems;
  } catch (error) {
    if (isMemoryAllocationError(error)) throw new Error(t('studio.arranger.errMemoryBudget'));
    throw error;
  }
}

async function exportArrangementAudio(format: AudioFormat, separate: boolean, signal: AbortSignal) {
  try {
    const { tracks, voices, instrumentGainBase, samples } = collectArrangementRenderTracks(parts.value.filter(includedInMix));
    const mix = new StereoMixAccumulator(samples);
    try {
      if (!separate) {
        for (const track of tracks) {
          const { stem } = await renderSingleArrangementTrack(track, samples, voices, instrumentGainBase, signal);
          mix.addPreparedStem(stem);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        return await encodeArrangementMix(mix, format, signal);
      }

      const prepared: (PreparedArrangementStem | null)[] = [];
      for (const track of tracks) {
        const { stem } = await renderSingleArrangementTrack(track, samples, voices, instrumentGainBase, signal);
        mix.addPreparedStem(stem);
        prepared.push(stem);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      const totalLength = Math.max(samples, mix.length);
      const peak = Math.max(1, mix.peak());
      mix.release();
      return await encodeArrangementStemsZip(prepared, totalLength, peak, format, signal);
    } finally {
      mix.release();
    }
  } catch (error) {
    if (isMemoryAllocationError(error)) throw new Error(t('studio.arranger.errMemoryBudget'));
    throw error;
  }
}

let stageBatchRequest: AbortController | undefined;

function cancelArrangerSend() {
  let cancelled = false;
  if (stageBatchRequest && !stageBatchRequest.signal.aborted) {
    stageBatchRequest.abort();
    cancelled = true;
  }
  if (rendering.value === 'send' && voiceRequest && !voiceRequest.signal.aborted) {
    voiceRequest.abort();
    cancelled = true;
  }
  if (cancelled) {
    store.pushToast(t('studio.arranger.sendProg.cancelledToast'), 'info', 2200);
  }
}

async function sendArrangementStems() {
  const selected = sendableTracks.value;
  if (rendering.value || !selected.length) return;
  const request = new AbortController();
  stageBatchRequest = request;
  rendering.value = 'send';

  const trackMeta: ArrangerSendTrackProgress[] = selected.map((part) => ({
    id: part.id,
    name: part.name,
    kind: voiceRowsFor(part).length > 0 ? 'vocal' : 'instrument',
    status: 'pending',
    percent: 0,
  }));
  const weights = trackMeta.map((tr) => (tr.kind === 'vocal' ? 3 : 1.5));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  const RENDER_SHARE = 84;
  const PACK_SHARE = 13;

  const syncOverall = (percent: number, detail: string) => {
    const rounded = Math.max(0, Math.min(100, Math.round(percent)));
    stageSendStatus.value = `${rounded}%`;
    sendProgress.value = {
      title: t('studio.arranger.sendProg.titleAll'),
      percent: rounded,
      detail,
      tracks: trackMeta.map((item) => ({ ...item })),
      cancellable: true,
    };
  };

  syncOverall(0, t('studio.arranger.sendProg.preparing'));
  try {
    const output = await renderArrangementStems(request.signal, selected, ({ index, total, track, update }) => {
      for (let k = 0; k < index; k++) {
        trackMeta[k].status = 'done';
        trackMeta[k].percent = 100;
        trackMeta[k].note = '';
      }
      const cur = trackMeta[index];
      if (cur) {
        cur.status = update.fraction >= 1 ? 'done' : 'active';
        cur.percent = Math.round(update.fraction * 100);
        if (update.phase === 'voice') {
          const vp = update.voiceProgress;
          cur.note = vp && vp.totalWindows > 1
            ? t('studio.arranger.sendProg.segNote', { done: Math.min(vp.totalWindows, vp.completedWindows + (vp.completedWindows < vp.totalWindows ? 1 : 0)), total: vp.totalWindows })
            : t('studio.arranger.sendProg.phaseVoice');
        } else if (update.phase === 'instrument') {
          cur.note = t('studio.arranger.sendProg.phaseInst');
        } else {
          cur.note = update.fraction >= 1 ? '' : t('studio.arranger.sendProg.phaseMix');
        }
      }
      const completedWeight = weights.slice(0, index).reduce((s, w) => s + w, 0) + (weights[index] ?? 1) * update.fraction;
      const pct = (completedWeight / totalWeight) * RENDER_SHARE;
      let detail: string;
      if (update.phase === 'voice') {
        const vp = update.voiceProgress;
        detail = vp && vp.totalWindows > 1
          ? t('studio.arranger.sendProg.trackVoiceSeg', {
            current: index + 1,
            total,
            name: track.part.name,
            done: Math.min(vp.totalWindows, vp.completedWindows + (vp.completedWindows < vp.totalWindows ? 1 : 0)),
            segs: vp.totalWindows,
          })
          : t('studio.arranger.sendProg.trackVoice', { current: index + 1, total, name: track.part.name });
      } else if (update.phase === 'instrument') {
        detail = t('studio.arranger.sendProg.trackInst', { current: index + 1, total, name: track.part.name });
      } else {
        detail = t('studio.arranger.sendProg.trackMix', { current: index + 1, total, name: track.part.name });
      }
      syncOverall(pct, detail);
    });
    request.signal.throwIfAborted();
    for (const item of trackMeta) {
      item.status = 'done';
      item.percent = 100;
      item.note = '';
    }

    const stems: NonNullable<WorkspaceAudio['stems']> = [];
    for (let i = 0; i < output.length; i++) {
      const s = output[i];
      syncOverall(
        RENDER_SHARE + (PACK_SHARE * i) / Math.max(1, output.length),
        t('studio.arranger.sendProg.packing', { current: i + 1, total: output.length, name: s.name }),
      );
      const file = await audioBufferFileAsync(s.audio, s.name, request.signal, (frac) => {
        const pct = RENDER_SHARE + (PACK_SHARE * (i + frac)) / Math.max(1, output.length);
        syncOverall(pct, t('studio.arranger.sendProg.packing', { current: i + 1, total: output.length, name: s.name }));
      });
      stems.push({
        partId: s.partId,
        sourceClipId: clipId.value,
        label: s.name,
        file,
        audio: s.audio,
        clip: s.voice?.clip,
        frames: s.voice?.frames,
        sourceKind: s.voice?.sourceKind,
      });
    }
    request.signal.throwIfAborted();
    syncOverall(99, t('studio.arranger.sendProg.openingStage'));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    request.signal.throwIfAborted();
    sendWorkspaceAudio('studio', { file: stems[0].file, stems });
  } catch (error) {
    if (!request.signal.aborted) {
      const msg = isMemoryAllocationError(error)
        ? t('studio.arranger.errMemoryBudget')
        : error instanceof Error
          ? error.message
          : t('studio.arranger.toastSendFailed');
      store.pushToast(msg, 'warning');
    }
  } finally {
    if (stageBatchRequest === request) {
      stageBatchRequest = undefined;
      rendering.value = null;
      stageSendStatus.value = '';
      sendProgress.value = null;
    }
  }
}

function stopMixPreview(opts?: { preserveCursor?: boolean; finalSmp?: number }) {
  if (!mixState.value) return;
  if (opts?.preserveCursor !== false && (opts?.finalSmp !== undefined || playheadSmp.value !== null)) {
    setPlaybackCursor(opts?.finalSmp ?? playheadSmp.value!);
  }
  const wasRendering = mixState.value === 'rendering';
  mixRequest?.abort();
  mixRequest = undefined;
  if (wasRendering) {
    abortIdleSharedRenderJobs(voiceJobs, false);
  }
  cancelMix?.();
  cancelMix = undefined;
  setLiveMixMasterGain = undefined;
  mixState.value = undefined;
  mixPrepLabel.value = '';
  mixRangeActive.value = false;
  playheadSmp.value = null;
}

function stopInstrumentPreview(opts?: { preserveCursor?: boolean; finalSmp?: number }) {
  if (opts?.preserveCursor !== false && instrumentPlaying.value && (opts?.finalSmp !== undefined || playheadSmp.value !== null)) {
    setPlaybackCursor(opts?.finalSmp ?? playheadSmp.value!);
  }
  stopMixPreview(opts);
  instrumentGeneration++;
  cancelInstrument?.();
  cancelInstrument = undefined;
  setLiveInstrumentMasterGain = undefined;
  instrumentPlaying.value = false;
  instrumentPreparing.value = false;
  playheadSmp.value = null;
}

async function ringKey(midi: number, tremolo = false, voiceOverride?: Instrument) {
  pressedMidi.value = midi;
  window.clearTimeout(noteGlowTimeout);
  noteGlowTimeout = window.setTimeout(() => { pressedMidi.value = null; }, 240);
  const keyVol = 0.95 * clampGain(masterGain.value, 1);
  if (keyVol <= 0) return;
  try {
    const context = studioAudioContext();
    if (context.state !== 'running') await context.resume();
    await strikeInstrument(context, voiceOverride ?? trackInstrument.value, midiHz(midi), 0.29, keyVol, tremolo);
  } catch {
    if (alive) store.pushToast(t('studio.arranger.toastInstPlayFailed'), 'warning');
  }
}

function editPitch(id: string, note: number, midi: number) {
  if (active.value.locked) return;
  const targetNote = timing.value.notes.find((n) => n.rowId === id && n.noteIndex === note);
  if (targetNote?.eventId) {
    changeEvent(targetNote.eventId, midi, targetNote.startSmp, targetNote.endSmp);
    void ringKey(midi);
    return;
  }
  const row = active.value.rows.find((item) => item.id === id);
  if (!row) return;
  const durSmp = row.preferredSmp ?? Math.round((SAMPLE_RATE_HZ * 60) / bpm.value);
  const startSmp = Math.max(leadingSmp, cursorSmp.value);
  const span: NoteSpan = { midi, startSmp, endSmp: startSmp + durSmp };
  if (!acceptNotes([span], active.value.events, true) || !validLyricPosition(row, [span], active.value.events)) return;
  editArranger(t('studio.arranger.cmdPitchLyric'), () => {
    active.value.events = [...active.value.events, { id: crypto.randomUUID(), ...span, velocity: 86, lyricId: row.id }];
    scoreDraft.value = null;
    mirrorPrimaryPartToProjectClip();
  });
  activeRowId.value = id;
  activeNoteIndex.value = 0;
  void ringKey(midi);
}

function transposeRange(semitones: number) {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const notes = rangeNotes.value;
  if (!notes.length || !semitones || !Number.isInteger(semitones)) return;
  if (notes.some((n) => n.midi + semitones < 0 || n.midi + semitones > 127)) {
    store.pushToast(t('studio.arranger.toastTransposeMidiLimit'), 'warning');
    return;
  }
  const { min, max } = noteTranspositionLimits(notes, true);
  if (semitones < min || semitones > max) {
    store.pushToast(t('studio.arranger.toastTransposeRangeLimit', { min, max }), 'warning');
    return;
  }
  const ids = new Set(notes.map((n) => n.eventId));
  const outside = active.value.events.filter((n) => !ids.has(n.id));
  if (notes.some((n) => !acceptNotes([{ midi: n.midi + semitones, startSmp: n.startSmp, endSmp: n.endSmp }], outside, !n.instrumental))) {
    return;
  }
  const nextPins = transposeArrangerPitchPins(active.value.pitchPins ?? [], notes.filter((n) => !n.instrumental), semitones);
  if (!nextPins) {
    store.pushToast(t('studio.arranger.toastTransposeF0Invalid'), 'warning');
    return;
  }
  editArranger(t('studio.arranger.cmdTransposeRange'), () => {
    active.value.events.forEach((n) => {
      if (ids.has(n.id)) n.midi += semitones;
    });
    active.value.pitchPins = nextPins;
    scoreDraft.value = null;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  roll.value?.revealTransposedNotes(notes, semitones);
}

const overlappingNoteIds = computed<Set<string>>(() => findOverlappingNoteIds(active.value.events, isVocalTrack.value));
const rangeOverlapCount = computed(() => {
  const hits = overlappingNoteIds.value;
  if (!hits.size || !selectedRange.value) return 0;
  return rangeNotes.value.filter((n) => n.eventId && hits.has(n.eventId)).length;
});

function moveRange(deltaSmp: number, semitones = 0) {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const notes = rangeNotes.value;
  if (!notes.length || (!deltaSmp && !semitones)) return;
  if (semitones && !Number.isInteger(semitones)) return;
  if (notes.some((n) => n.midi + semitones < 0 || n.midi + semitones > 127)) {
    store.pushToast(t('studio.arranger.toastTransposeMidiLimit'), 'warning');
    return;
  }
  const ids = new Set(notes.map((n) => n.eventId).filter((id): id is string => Boolean(id)));
  if (!ids.size) return;
  const shifted = active.value.events.map((ev) => (
    ids.has(ev.id)
      ? { ...ev, midi: ev.midi + semitones, startSmp: ev.startSmp + deltaSmp, endSmp: ev.endSmp + deltaSmp }
      : { ...ev }
  ));
  if (shifted.some((ev) => ids.has(ev.id) && (ev.startSmp < leadingSmp || ev.endSmp > MAX_ARRANGER_SMP))) {
    store.pushToast(t('studio.arranger.toastNoteRange15Min'), 'warning');
    return;
  }
  let finalEvents = shifted;
  let trimmedNotice = 0;
  if (isVocalTrack.value) {
    const resolved = resolveOnsetWinsOverlaps(shifted, true);
    finalEvents = resolved.notes;
    trimmedNotice = resolved.trimmedCount;
    // Ensure lyric row chronological order stays valid after shifting/trimming
    const rank = new Map(active.value.rows.map((r, i) => [r.id, i]));
    const boundChrono = finalEvents
      .filter((ev) => ev.lyricId && rank.has(ev.lyricId))
      .sort((a, b) => a.startSmp - b.startSmp || a.endSmp - b.endSmp);
    for (let i = 1; i < boundChrono.length; i++) {
      const prevRank = rank.get(boundChrono[i - 1].lyricId!)!;
      const curRank = rank.get(boundChrono[i].lyricId!)!;
      if (curRank < prevRank || boundChrono[i].startSmp < boundChrono[i - 1].endSmp) {
        store.pushToast(t('studio.arranger.toastOverlapMoveBlocked'), 'warning');
        return;
      }
    }
  }
  const nextPins = moveArrangerPitchPins(
    active.value.pitchPins ?? [],
    notes.filter((n) => !n.instrumental),
    deltaSmp,
    semitones,
  );
  if (!nextPins) {
    store.pushToast(t('studio.arranger.toastTransposeF0Invalid'), 'warning');
    return;
  }
  editArranger(t('studio.arranger.cmdMoveRange'), () => {
    active.value.events = finalEvents;
    active.value.pitchPins = nextPins;
    if (selectedRange.value) {
      const rangeDelta = Math.max(
        leadingSmp - selectedRange.value.startSmp,
        Math.min(MAX_ARRANGER_SMP - selectedRange.value.endSmp, deltaSmp),
      );
      selectedRange.value = {
        startSmp: selectedRange.value.startSmp + rangeDelta,
        endSmp: selectedRange.value.endSmp + rangeDelta,
      };
    }
    scoreDraft.value = null;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  if (trimmedNotice > 0) {
    store.pushToast(t('studio.arranger.toastOverlapsTrimmed', { count: trimmedNotice }), 'info', 2600);
  }
  if (semitones) roll.value?.revealTransposedNotes(notes, semitones);
}

function fixRangeOverlaps() {
  if (active.value.locked) {
    store.pushToast(t('studio.arranger.toastTrackLocked'), 'info');
    return;
  }
  const scopeIds = new Set(rangeNotes.value.map((n) => n.eventId).filter((id): id is string => Boolean(id)));
  if (!scopeIds.size) return;
  const resolved = resolveOnsetWinsOverlaps(active.value.events, isVocalTrack.value, scopeIds);
  if (!resolved.trimmedCount) {
    store.pushToast(
      resolved.remainingSameStart > 0
        ? t('studio.arranger.toastSameStartOverlapsKept', { count: resolved.remainingSameStart })
        : t('studio.arranger.toastNoOverlaps'),
      'info',
    );
    return;
  }
  editArranger(t('studio.arranger.cmdFixOverlaps'), () => {
    active.value.events = resolved.notes;
    scoreDraft.value = null;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
  store.pushToast(t('studio.arranger.toastOverlapsFixed', { count: resolved.trimmedCount }), 'success', 2400);
}

function resizeNote(id: string, note: number, beats: number) {
  const targetNote = timing.value.notes.find((n) => n.rowId === id && n.noteIndex === note);
  if (!targetNote?.eventId || !Number.isFinite(beats) || beats <= 0) return;
  const durSmp = Math.max(1, Math.round((beats * 60 * SAMPLE_RATE_HZ) / bpm.value));
  changeEvent(targetNote.eventId, targetNote.midi, targetNote.startSmp, targetNote.startSmp + durSmp);
}

function strikeKey(midi: number, allowAssign: boolean) {
  const row = activeRow.value;
  const hasNotes = row ? active.value.events.some((n) => n.lyricId === row.id) : true;
  if (allowAssign && row && !row.instrumental && !hasNotes && !active.value.locked) {
    // Place note right after the previous syllable's end or at leadingSmp
    const rowIdx = active.value.rows.findIndex((r) => r.id === row.id);
    let start = leadingSmp;
    for (let i = rowIdx - 1; i >= 0; i--) {
      const prevEvents = active.value.events.filter((e) => e.lyricId === active.value.rows[i].id);
      if (prevEvents.length) {
        start = Math.max(...prevEvents.map((e) => e.endSmp));
        break;
      }
    }
    const dur = row.preferredSmp ?? Math.round((SAMPLE_RATE_HZ * 60) / bpm.value);
    const span: NoteSpan = { midi, startSmp: start, endSmp: start + dur };
    if (acceptNotes([span], active.value.events, true) && validLyricPosition(row, [span], active.value.events)) {
      editArranger(t('studio.arranger.cmdKeyAssignPitch'), () => {
        active.value.events = [...active.value.events, { id: crypto.randomUUID(), ...span, velocity: 86, lyricId: row.id }];
        scoreDraft.value = null;
        mirrorPrimaryPartToProjectClip();
      });
      void ringKey(midi);
      // Auto-advance to next unscored lyric for smooth keyboard entry
      const nextUnscored = active.value.rows.slice(rowIdx + 1).find((r) => !active.value.events.some((e) => e.lyricId === r.id));
      if (nextUnscored) activeRowId.value = nextUnscored.id;
      return;
    }
  }
  void ringKey(midi);
}

function setPlaybackCursor(sample: number) {
  const maxEnd = Math.max(1, visibleEndSmp.value, mixEndSmp.value);
  cursorSmp.value = Math.max(0, Math.min(maxEnd, Math.round(sample)));
}

function seekPlayback(sample: number) {
  setPlaybackCursor(sample);
  if (mixState.value === 'rendering') mixStartSmp = cursorSmp.value;
  else if (mixState.value) {
    const range = mixRangeActive.value ? selectedRange.value : undefined;
    const withinRange = range && cursorSmp.value >= range.startSmp && cursorSmp.value < range.endSmp;
    void previewMix(cursorSmp.value, mixMode.value, withinRange ? range : undefined);
  } else if (instrumentPlaying.value) {
    const range = selectedRange.value;
    const withinRange = range && cursorSmp.value >= range.startSmp && cursorSmp.value < range.endSmp;
    void previewInstrument(playingInstrumentRange && Boolean(withinRange), cursorSmp.value);
  } else if (voicePlaybackSource.value && (store.isPlaying.value || rendering.value === 'audition' || rendering.value === 'syllable')) {
    const playingPart = (voicePlaybackPartId.value ? parts.value.find((p) => p.id === voicePlaybackPartId.value) : undefined) ?? active.value;
    void renderVoice('audition', voicePlaybackSource.value, cursorSmp.value, 'studio', playingPart);
  }
}

function setInstrumentRange(startSmp: number, endSmp: number) {
  rangeInstrument.value = selectedRange.value ? rangeInstrument.value : trackInstrument.value;
  selectedRange.value = endSmp > startSmp ? { startSmp, endSmp } : undefined;
  setPlaybackCursor(startSmp);
}

function deleteRangeNotes() {
  const part = active.value;
  if (part.locked || !selectedRange.value || !rangeNotes.value.length) return;
  const range = selectedRange.value;
  const remaining = part.events.filter((n) => !noteInRange(n, range));
  editArranger(t('studio.arranger.cmdDeleteRangeNotes'), () => {
    part.events = remaining;
    part.pitchPins = restrictArrangerPitchPins(part.pitchPins ?? [], remaining.filter((n) => n.lyricId));
    scoreDraft.value = null;
    clearRange();
    voicePopupAnchor.value = undefined;
    stopInstrumentPreview();
    stopVoicePreview();
    mirrorPrimaryPartToProjectClip();
  });
}

function deleteRangeKey(event: KeyboardEvent) {
  if (
    !selectedRange.value
    || !rangeNotes.value.length
    || active.value.locked
    || event.defaultPrevented
    || event.isComposing
    || event.repeat
    || (event.target instanceof Element && event.target.closest('input,textarea,[contenteditable=true],[role=listbox]'))
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  deleteRangeNotes();
}

function clearRange() {
  if (instrumentPlaying.value && playingInstrumentRange) stopInstrumentPreview();
  if (mixState.value && mixRangeActive.value) stopMixPreview();
  selectedRange.value = undefined;
}

function assignRangeInstrument() {
  const range = selectedRange.value;
  if (!range) return;
  const assigned = { ...range, instrument: rangeInstrument.value };
  editArranger(t('studio.arranger.cmdAssignRangeInst'), () => {
    active.value.instrumentRegions = [...(active.value.instrumentRegions ?? []), assigned];
  });
  store.pushToast(t('studio.arranger.toastRangeInstSet', { label: rangeInstrumentLabel.value }), 'success');
}

async function previewInstrument(selectionOnly = false, seekSmp?: number) {
  if (instrumentPlaying.value) {
    const samePreview = selectionOnly === playingInstrumentRange;
    stopInstrumentPreview();
    if (samePreview && seekSmp === undefined) return;
  }
  const range = selectionOnly ? selectedRange.value : undefined;
  if (selectionOnly && !range) return;

  let startSmp = 0;
  let endSmp = 0;
  let cues: InstrumentCue[] = [];
  let chosenVoice: Instrument = trackInstrument.value;

  if (selectionOnly && range) {
    const issue = compilationIssue(false);
    if (issue) {
      store.pushToast(issue, 'warning');
      return;
    }
    const rawEnd = Math.min(range.endSmp, timing.value.endSmp);
    const win = seekSmp !== undefined
      ? {
          start: Math.max(range.startSmp, Math.min(seekSmp, Math.max(range.startSmp, rawEnd - 1))),
          end: rawEnd,
          resumed: true,
        }
      : resolvePlaybackWindow({
          playhead: cursorSmp.value,
          totalStart: 0,
          totalEnd: timing.value.endSmp,
          selection: { start: range.startSmp, end: range.endSmp },
          nearEndTolerance: msToSamples(80),
        });
    if (!win) {
      store.pushToast(t('studio.arranger.toastRangeNoNotes'), 'warning');
      return;
    }
    startSmp = win.start;
    endSmp = win.end;
    if (!win.resumed) setPlaybackCursor(startSmp);
    let sourceNotes = timing.value.notes.filter((note) => note.endSmp > startSmp && note.startSmp < endSmp);
    if (!sourceNotes.length && seekSmp === undefined && startSmp > range.startSmp) {
      startSmp = range.startSmp;
      setPlaybackCursor(startSmp);
      sourceNotes = timing.value.notes.filter((note) => note.endSmp > startSmp && note.startSmp < endSmp);
    }
    if (!sourceNotes.length) {
      store.pushToast(t('studio.arranger.toastRangeNoNotes'), 'warning');
      return;
    }
    chosenVoice = rangeInstrument.value;
    const rangeTrackGain = clampGain(active.value.gain, 1);
    cues = arrangementInstrumentCues(sourceNotes, { startSmp, endSmp }, chosenVoice, undefined)
      .map((cue) => ({ ...cue, volume: cue.volume * rangeTrackGain }));
  } else {
    const enabledTracks = parts.value.filter(includedInMix).map((part) => {
      const timeline = part === active.value ? timing.value : timingForPart(part);
      return {
        part,
        timeline,
        timbre: part.interludeInstrument ?? instrument.value,
        gain: Math.max(0, Math.min(2, part.gain ?? 1)),
      };
    });
    if (!enabledTracks.length) {
      store.pushToast(hasSoloTrack.value ? t('studio.arranger.toastSoloNoNotes') : t('studio.arranger.toastNoActiveAnyShort'), 'warning');
      return;
    }
    endSmp = Math.max(...enabledTracks.map((t) => t.timeline.endSmp));
    const wholeRange = { startSmp: 0, endSmp };

    const explicitTracks = enabledTracks.map((t) => ({
      ...t,
      cues: arrangementInstrumentCues(
        t.timeline.notes,
        wholeRange,
        t.timbre,
        arrangementInstrumentRegions(t.timeline.notes, t.part.interludeInstrument, t.part.instrumentRegions),
        false,
      ),
    })).filter((t) => t.cues.length > 0);

    const targetTracks = explicitTracks.length
      ? explicitTracks
      : enabledTracks.map((t) => ({
        ...t,
        cues: arrangementInstrumentCues(
          t.timeline.notes,
          wholeRange,
          t.timbre,
          arrangementInstrumentRegions(t.timeline.notes, t.part.interludeInstrument, t.part.instrumentRegions),
          true,
        ),
      })).filter((t) => t.cues.length > 0);

    const cuesEndSmp = targetTracks.reduce(
      (max, tr) => Math.max(max, ...tr.cues.map((c) => Math.round((c.at + c.duration) * SAMPLE_RATE_HZ))),
      0,
    );
    const effectiveEndSmp = cuesEndSmp > 0 ? Math.min(endSmp, cuesEndSmp) : endSmp;
    const win = seekSmp !== undefined
      ? { start: Math.max(0, Math.min(seekSmp, Math.max(0, endSmp - 1))), resumed: true }
      : resolvePlaybackWindow({
          playhead: cursorSmp.value,
          totalStart: 0,
          totalEnd: Math.max(1, effectiveEndSmp),
          nearEndTolerance: msToSamples(80),
        });
    startSmp = win ? win.start : 0;
    if (seekSmp === undefined && (!win || !win.resumed)) setPlaybackCursor(startSmp);
    const startSec = startSmp / SAMPLE_RATE_HZ;

    const gainScale = 1 / Math.sqrt(Math.max(1, targetTracks.length));
    cues = targetTracks.flatMap(({ part, gain, cues: trackCues }) => trackCues.flatMap((cue): InstrumentCue[] => {
      const end = cue.at + cue.duration;
      if (end <= startSec) return [];
      const at = Math.max(cue.at, startSec);
      return [{ ...cue, at: at - startSec, duration: end - at, volume: cue.volume * gainScale * gain, lane: part.id }];
    }));
    if (!cues.length) {
      store.pushToast(t('studio.arranger.toastNoInstAfterCursor'), 'warning');
      return;
    }
    chosenVoice = targetTracks[0]?.timbre ?? trackInstrument.value;
  }

  stopVoicePreview();
  const gen = ++instrumentGeneration;
  instrumentPlaying.value = true;
  instrumentPreparing.value = true;
  playingInstrumentRange = selectionOnly;
  const reportFailure = () => {
    if (gen !== instrumentGeneration) return;
    stopInstrumentPreview();
    store.pushToast(t('studio.arranger.toastInstPreviewFailed'), 'warning');
  };
  try {
    const audio = studioAudioContext();
    if (audio.state !== 'running') await audio.resume();
    if (gen !== instrumentGeneration) return;
    const cancel = await playInstrumentTimeline(
      audio,
      chosenVoice,
      cues,
      (endSmp - startSmp) / SAMPLE_RATE_HZ,
      (t) => { playheadSmp.value = startSmp + Math.round(t * SAMPLE_RATE_HZ); },
      () => { stopInstrumentPreview({ finalSmp: endSmp }); },
      () => gen === instrumentGeneration,
      reportFailure,
      undefined,
      undefined,
      clampGain(masterGain.value, 1),
      (setter) => { setLiveInstrumentMasterGain = setter; },
    );
    if (gen !== instrumentGeneration) cancel?.();
    else {
      cancelInstrument = cancel;
      instrumentPreparing.value = false;
    }
  } catch {
    reportFailure();
  }
}

let voiceRequest: AbortController | undefined;
let voicePreviewGeneration = 0;
const voicePlaybackSource = ref<VocalSourceKind>();
const voicePlaybackPartId = ref<string>();
let voicePlaybackAction: 'audition' | 'syllable' | undefined;

const voiceRenderKey = (part: VoiceDraft) =>
  `${currentDraftKey.value}/${part.id}/${part.useReconstructedPose !== false && part.reconstructedRef ? 'recon' : 'ipa'}`;

function voiceSynthesisOptions(
  part: VoiceDraft,
  clip: Clip,
  signal: AbortSignal,
  speakerWavBase64?: string | null,
) {
  const warpedRef = part.reconstructedRef && part.useReconstructedPose !== false
    ? warpReconstructedReference(part.reconstructedRef, clip)
    : undefined;
  return {
    warpedRef,
    options: {
      annotation: true,
      phrase: clip,
      cacheWaveform: false,
      signal,
      speakerProfile: voiceRenderMode.value === 'neural' ? effectivePartSpeakerRefId(part) : undefined,
      speakerWavBase64: voiceRenderMode.value === 'neural' ? (speakerWavBase64 ?? null) : null,
      ipaPoseSource: warpedRef ? undefined : textPoseSource.value,
      referenceTrack: warpedRef
        ? {
          m27RowsPa: warpedRef.m27RowsPa,
          frames: warpedRef.frames,
          durationSmp: warpedRef.durationSmp,
          preservePressure: !part.rows.some((row) => row.diminuendo),
        }
        : undefined,
    },
  };
}

async function applyModelIpaPosesToArrangerClip(clip: Clip, part: VoiceDraft, signal?: AbortSignal): Promise<void> {
  if (part.reconstructedRef && part.useReconstructedPose !== false) return;
  const mode = textPoseSource.value;
  if (mode === 'current') return;
  const spk = (clip.voice_id ? store.project.value.voices[clip.voice_id]?.speaker : undefined) ?? 'JD2';
  if (!['JD2', 'JD2-2D'].includes(spk)) return;
  const segments = clip.syllable_order.flatMap((id) => {
    const syllable = clip.syllables[id];
    return syllable && resolveSyllablePoseSource(mode, syllable) === 'model' ? syllable.segments : [];
  });
  if (!segments.length) return;
  const phones = new Map<string, { ipa: string; closure: boolean }>();
  const keys = segments.map((segment) => {
    const phone = { ipa: nasalPoseIpa(segment.ipa), closure: Boolean(segment.stop_timing) };
    const key = JSON.stringify(phone);
    phones.set(key, phone);
    return key;
  });
  try {
    const poses = await loadModelDefaultIpaPoses([...phones.values()]);
    if (signal?.aborted) return;
    const byKey = new Map([...phones.keys()].map((key, index) => [key, poses[index]]));
    segments.forEach((segment, index) => {
      const pose = byKey.get(keys[index]);
      if (!pose) return;
      segment.params = [...pose];
      segment.lip_width = DEFAULT_TRACT_EXTRAS.lip_width;
      segment.larynx_height_cm = DEFAULT_TRACT_EXTRAS.larynx_height;
      segment.manual_root = DEFAULT_TRACT_EXTRAS.manual_root;
      segment.tongue_shape = [...DEFAULT_TRACT_EXTRAS.tongue_shape];
      segment.lip_shape = [...DEFAULT_TRACT_EXTRAS.lip_shape];
    });
  } catch {
    // Keep compiled baseline poses if the local model pose endpoint is offline.
  }
}

interface CompiledVoiceCacheEntry {
  signature: string;
  clip: Clip;
  sourceKind: VocalSourceKind;
  partSpeakerWav: string | null;
}

const compiledVoiceCache = new Map<string, CompiledVoiceCacheEntry>();

async function prepareCompiledVoice(
  part: VoiceDraft,
  timeline: ReturnType<typeof timingForPart>,
  voiceId: string,
  signal: AbortSignal,
  signature: string,
): Promise<CompiledVoiceCacheEntry | undefined> {
  const key = voiceRenderKey(part);
  const cached = compiledVoiceCache.get(key);
  if (cached?.signature === signature) return cached;
  const sourceKind: VocalSourceKind = part.reconstructedRef && part.useReconstructedPose !== false ? 'audio-reconstruct' : 'ipa-synth';
  if (sourceKind === 'ipa-synth' && textPoseSource.value === 'model') {
    const speaker = store.project.value.voices[voiceId]?.speaker ?? 'JD2';
    if (speaker === 'JD2' || speaker === 'JD2-2D') prepareModelDefaultIpaSynthesis();
  }
  const result = compileVoicePart(`arranged-${crypto.randomUUID()}`, voiceId, part, timeline);
  if (!result.clip) throw new Error(result.issue);
  const clip = result.clip;
  await applyModelIpaPosesToArrangerClip(clip, part, signal);
  if (signal.aborted) return;
  const partSpeakerWav = voiceRenderMode.value === 'neural'
    ? await resolveSpeakerReferenceAudio(effectivePartSpeakerRefId(part))
    : null;
  if (signal.aborted) return;
  const entry: CompiledVoiceCacheEntry = { signature, clip, sourceKind, partSpeakerWav };
  compiledVoiceCache.set(key, entry);
  if (compiledVoiceCache.size > 12) {
    const oldest = compiledVoiceCache.keys().next().value;
    if (oldest && oldest !== key) compiledVoiceCache.delete(oldest);
  }
  return entry;
}

function buildRenderedVoiceFromSynthesis(
  signature: string,
  clip: Clip,
  sourceKind: VocalSourceKind,
  warpedRef: ReturnType<typeof warpReconstructedReference> | undefined,
  synthesis: { audio: AudioBuffer; frames?: AnnotationTractFrame[]; m27RowsPa?: number[][] },
): RenderedVoice {
  const frames = synthesis.frames ?? warpedRef?.frames ?? clip.syllable_order
    .flatMap((id) => clip.syllables[id].segments)
    .filter((segment) => segment.params?.length === 19)
    .map((segment) => ({
      u: (segment.start_smp - clip.start_smp) / Math.max(1, clip.end_smp - clip.start_smp),
      params: [...segment.params!],
    }));
  return {
    signature,
    clip,
    frames,
    sourceKind,
    audio: synthesis.audio,
    m27RowsPa: synthesis.m27RowsPa ?? warpedRef?.m27RowsPa,
    actualF0Points: synthesis.m27RowsPa?.length ? extractF0PointsFromRows(synthesis.m27RowsPa) : undefined,
  };
}

function voiceRenderJobOptions(
  part: VoiceDraft,
  timeline: ReturnType<typeof timingForPart>,
  voiceId: string,
  streamPlay?: PlayAudioOptions,
  onProgress?: (progress: ArrangementSynthProgress) => void,
  consumerSignal?: AbortSignal,
) {
  const signature = renderSignature(part);
  const key = voiceRenderKey(part);
  const projectId = store.project.value.id;
  const clipKey = currentDraftKey.value;
  return {
    jobs: voiceJobs,
    key,
    signature,
    onProgress,
    cachedProgress: { completedWindows: 1, totalWindows: 1, windowIndex: 0, fromCache: true } satisfies ArrangementSynthProgress,
    consumerSignal,
    start: async ({
      controller,
      onProgress: emitProgress,
      markReady,
    }: {
      controller: AbortController;
      onProgress: (progress: ArrangementSynthProgress) => void;
      markReady: (value: RenderedVoice) => void;
    }): Promise<RenderedVoice | undefined> => {
      const isCurrent = () => alive && !controller.signal.aborted && projectId === store.project.value.id
        && clipKey === currentDraftKey.value && parts.value.includes(part) && renderSignature(part) === signature;
      const prepared = await prepareCompiledVoice(part, timeline, voiceId, controller.signal, signature);
      if (!prepared || !isCurrent()) return;
      const { clip, sourceKind, partSpeakerWav } = prepared;
      const { warpedRef, options } = voiceSynthesisOptions(part, clip, controller.signal, partSpeakerWav);
      const synthesis = await synthesizeArrangement(
        store,
        clip,
        { ...options, returnControlTrack: true, streamPlay },
        isCurrent,
        {
          ...arrangerStreamWindowOptions(),
          onProgress: emitProgress,
        },
      );
      if (!synthesis) return;
      const rendered = buildRenderedVoiceFromSynthesis(signature, clip, sourceKind, warpedRef, synthesis);
      markReady(rendered);
      if (active.value === part) renderedVoice.value = rendered;
      return rendered;
    },
  };
}

function getVoiceRender(
  part: VoiceDraft,
  timeline: ReturnType<typeof timingForPart>,
  voiceId: string,
  streamPlay?: PlayAudioOptions,
  onProgress?: (progress: ArrangementSynthProgress) => void,
  consumerSignal?: AbortSignal,
  abortIfIdle = false,
) {
  const result = acquireSharedRenderJob({
    ...voiceRenderJobOptions(part, timeline, voiceId, streamPlay, onProgress, consumerSignal),
    abortIfIdle,
  });
  return {
    ...result,
    startsStream: result.created && Boolean(streamPlay),
  };
}

async function awaitVoiceRender(
  part: VoiceDraft,
  timeline: ReturnType<typeof timingForPart>,
  voiceId: string,
  signal: AbortSignal,
  onProgress?: (progress: ArrangementSynthProgress) => void,
): Promise<RenderedVoice | undefined> {
  return await awaitSharedRenderJob(
    voiceRenderJobOptions(part, timeline, voiceId, undefined, onProgress, signal),
  );
}

function clipWindowBufferToPlaybackRange(
  audio: AudioBuffer,
  chunkStartSmp: number,
  rangeStartSmp: number,
  rangeEndSmp: number,
  fadeOuterStart: boolean,
  fadeOuterEnd: boolean,
): { audio: AudioBuffer; startSmp: number } | undefined {
  const chunkEndSmp = chunkStartSmp + audio.length;
  const clampedStart = Math.max(chunkStartSmp, rangeStartSmp);
  const clampedEnd = Math.min(chunkEndSmp, rangeEndSmp);
  if (clampedEnd <= clampedStart) return undefined;
  const needsCrop = clampedStart > chunkStartSmp || clampedEnd < chunkEndSmp;
  const out = needsCrop
    ? cropVoicePreview(audio, clampedStart - chunkStartSmp, clampedEnd - chunkStartSmp)
    : audio;
  if (!out) return undefined;
  if ((fadeOuterStart && clampedStart === rangeStartSmp) || (fadeOuterEnd && clampedEnd === rangeEndSmp)) {
    const copy = needsCrop
      ? out
      : cropVoicePreview(out, 0, out.length)!;
    const fadeLen = Math.min(Math.round(copy.sampleRate * 0.008), Math.floor(copy.length / 2));
    for (let ch = 0; ch < copy.numberOfChannels; ch++) {
      const data = copy.getChannelData(ch);
      if (fadeOuterStart && clampedStart === rangeStartSmp) {
        for (let i = 0; i < fadeLen; i++) data[i] *= i / fadeLen;
      }
      if (fadeOuterEnd && clampedEnd === rangeEndSmp) {
        for (let i = 0; i < fadeLen; i++) data[data.length - 1 - i] *= i / fadeLen;
      }
    }
    return { audio: copy, startSmp: clampedStart };
  }
  return { audio: out, startSmp: clampedStart };
}

async function previewSelectionMix(mode: 'all' | 'vocals', seekSmp?: number) {
  const range = selectedRange.value;
  if (!range || range.endSmp <= range.startSmp) return;
  await previewMix(seekSmp, mode, range);
}

async function previewMix(seekSmp?: number, mode: 'all' | 'vocals' = 'all', rangeBounds?: ArrangerTimeRange) {
  const isRange = Boolean(rangeBounds);
  const wasActive = Boolean(mixState.value);
  const sameTarget = mixMode.value === mode && mixRangeActive.value === isRange;
  if (wasActive) stopMixPreview();
  if (wasActive && sameTarget && seekSmp === undefined) return;
  if (rendering.value === 'send') return;
  const allIncluded = parts.value.filter(includedInMix).map((part) => ({
    part,
    timeline: part === active.value ? timing.value : timingForPart(part),
    voice: voiceRowsFor(part).length > 0,
    gain: Math.max(0, Math.min(2, part.gain ?? 1)),
  }));
  const tracks = mode === 'vocals' ? allIncluded.filter((t) => t.voice) : allIncluded;
  if (!tracks.length) {
    store.pushToast(
      mode === 'vocals'
        ? (hasSoloTrack.value ? t('studio.arranger.toastSoloNoVocal') : t('studio.arranger.toastNoActiveVocal'))
        : t('studio.arranger.toastNoActiveAny'),
      'warning',
    );
    return;
  }
  for (const track of tracks) {
    if (track.voice && !compilationIssue(true, track.part, track.timeline, { allowMissingIpa: true })) {
      if (promptMissingIpaForPart(track.part)) return;
    }
    const issue = compilationIssue(track.voice, track.part, track.timeline);
    if (issue) {
      store.pushToast(`${track.part.name} · ${issue}`, 'warning');
      return;
    }
  }
  const totalEndSmp = Math.max(...tracks.map((track) => track.timeline.endSmp));
  const nearEndSmp = msToSamples(80);
  let boundedStartSmp: number;
  let boundedEndSmp: number;
  if (seekSmp !== undefined) {
    const rangeStart = rangeBounds ? Math.max(0, Math.min(rangeBounds.startSmp, Math.max(0, totalEndSmp - 1))) : 0;
    boundedEndSmp = rangeBounds
      ? Math.min(totalEndSmp, Math.max(rangeStart, rangeBounds.endSmp))
      : totalEndSmp;
    boundedStartSmp = rangeBounds
      ? Math.max(rangeStart, Math.min(seekSmp, Math.max(rangeStart, boundedEndSmp - 1)))
      : Math.max(0, Math.min(seekSmp, Math.max(0, totalEndSmp - 1)));
  } else {
    const win = resolvePlaybackWindow({
      playhead: cursorSmp.value,
      totalStart: 0,
      totalEnd: totalEndSmp,
      selection: rangeBounds ? { start: rangeBounds.startSmp, end: rangeBounds.endSmp } : null,
      nearEndTolerance: nearEndSmp,
    });
    if (!win) {
      store.pushToast(t('studio.arranger.toastRangeNoAudible'), 'warning');
      return;
    }
    boundedStartSmp = win.start;
    boundedEndSmp = win.end;
    if (!win.resumed) setPlaybackCursor(boundedStartSmp);
  }
  if (boundedEndSmp <= boundedStartSmp) {
    store.pushToast(t('studio.arranger.toastRangeNoAudible'), 'warning');
    return;
  }

  stopInstrumentPreview();
  stopVoicePreview();
  const request = new AbortController();
  mixRequest = request;
  mixMode.value = mode;
  mixRangeActive.value = isRange;
  const isCurrent = () => alive && mixRequest === request && !request.signal.aborted;
  mixEndSmp.value = boundedEndSmp;
  mixStartSmp = boundedStartSmp;
  mixState.value = 'rendering';
  const playRange = { startSmp: boundedStartSmp, endSmp: boundedEndSmp };

  // Never secretly double pure vocal tracks with hidden piano; in vocals-only mode skip instruments completely
  const instrumentTracks = mode === 'vocals'
    ? []
    : tracks.map(({ part, timeline, gain }) => ({
      part,
      gain,
      cues: arrangementInstrumentCues(
        timeline.notes,
        playRange,
        part.interludeInstrument ?? instrument.value,
        arrangementInstrumentRegions(timeline.notes, part.interludeInstrument, part.instrumentRegions),
        false,
      ),
    })).filter((track) => track.cues.length > 0);

  const voiceId = targetVoiceId.value;
  try {
    const context = studioAudioContext();
    if (context.state !== 'running') await context.resume();
    if (!isCurrent()) return;

    const voiceTracks = tracks.filter((track) => track.voice);
    const voiceTrackCount = Math.max(1, voiceTracks.length);
    const initialStems: PlaybackStem[] = [];
    const deferredPushQueue: PlaybackStem[] = [];
    let pushLiveStem: ((stem: PlaybackStem) => void) | undefined;
    const enqueueOrPushStem = (stem: PlaybackStem) => {
      if (pushLiveStem) pushLiveStem(stem);
      else deferredPushQueue.push(stem);
    };

    const backgroundTasks: Promise<void>[] = [];
    const marginSmp = msToSamples(80);
    const startSec = boundedStartSmp / SAMPLE_RATE_HZ;
    const useAutoGain = synthesisGainMode.value === 'peak';
    const isBrowserNeuralMix = __APP_STATIC_WEB__ && voiceRenderMode.value === 'neural';

    type PreparedMixTrack = {
      part: VoiceDraft;
      gain: number;
      signature: string;
      key: string;
      clip: Clip;
      sourceKind: VocalSourceKind;
      warpedRef: ReturnType<typeof voiceSynthesisOptions>['warpedRef'];
      options: ReturnType<typeof voiceSynthesisOptions>['options'];
      synthFromSmp: number;
      synthToSmp: number;
      isFullSongFromZero: boolean;
      uncachedWindows: number;
    };

    const uncachedCandidates: Array<{ part: VoiceDraft; timeline: ReturnType<typeof timingForPart>; gain: number; signature: string; key: string }> = [];
    for (const { part, timeline, gain } of voiceTracks) {
      const signature = renderSignature(part);
      const key = voiceRenderKey(part);
      const ready = voiceJobs.get(key)?.ready;

      // Fast path: full-track render is already cached in memory -> crop & play in 0 ms
      if (ready && ready.signature === signature) {
        const clipped = clipWindowBufferToPlaybackRange(
          ready.audio,
          ready.clip.start_smp,
          boundedStartSmp,
          boundedEndSmp,
          isRange,
          isRange,
        );
        if (clipped) {
          initialStems.push({
            audio: clipped.audio,
            at: Math.max(0, clipped.startSmp / SAMPLE_RATE_HZ - startSec),
            offset: 0,
            gain: ((useAutoGain ? voicePlaybackGain(ready.audio) : 1) / Math.sqrt(voiceTrackCount)) * gain,
          });
        }
        continue;
      }
      uncachedCandidates.push({ part, timeline, gain, signature, key });
    }

    // Fail fast once if the local desktop engine is offline instead of spamming N duplicate toasts across N tracks.
    if (uncachedCandidates.length > 0 && !__APP_STATIC_WEB__ && store.engineStatus.value !== 'python-vtl') {
      const probed = await store.probeEngine();
      if (!isCurrent()) return;
      if (probed !== 'python-vtl') {
        const isPortable = typeof __APP_PORTABLE__ !== 'undefined' && Boolean(__APP_PORTABLE__);
        stopMixPreview();
        store.pushToast(
          t(isPortable ? 'workbench.synthEngineOfflinePortable' : 'workbench.synthEngineOffline', {
            mode: voiceRenderLabels[voiceRenderMode.value],
          }),
          'warning',
        );
        return;
      }
    }

    const preparedTracks: PreparedMixTrack[] = [];
    const probeWinOpts = isBrowserNeuralMix ? ARRANGER_WEB_PREBUFFER_WINDOW_OPTIONS : arrangerStreamWindowOptions();
    for (const item of uncachedCandidates) {
      const prepared = await prepareCompiledVoice(item.part, item.timeline, voiceId, request.signal, item.signature);
      if (!isCurrent()) return;
      if (!prepared) continue;
      const { clip, sourceKind, partSpeakerWav } = prepared;
      if (clip.end_smp <= boundedStartSmp || clip.start_smp >= boundedEndSmp) continue;

      const rawFrom = boundedStartSmp > clip.start_smp
        ? Math.floor((boundedStartSmp - marginSmp) / FRAME_SMP) * FRAME_SMP
        : clip.start_smp;
      const rawTo = boundedEndSmp < clip.end_smp
        ? Math.ceil((boundedEndSmp + marginSmp) / FRAME_SMP) * FRAME_SMP
        : clip.end_smp;
      const synthFromSmp = Math.max(clip.start_smp, rawFrom);
      const synthToSmp = Math.min(clip.end_smp, rawTo);
      if (synthToSmp <= synthFromSmp) continue;

      const isFullSongFromZero = !isRange && synthFromSmp <= clip.start_smp && synthToSmp >= clip.end_smp;
      const { warpedRef, options } = voiceSynthesisOptions(item.part, clip, request.signal, partSpeakerWav);
      const cacheProbe = countUncachedArrangementWindows(
        store,
        clip,
        {
          ...options,
          startSmp: synthFromSmp,
          endSmp: synthToSmp,
          returnControlTrack: isFullSongFromZero,
        },
        probeWinOpts,
      );
      preparedTracks.push({
        part: item.part,
        gain: item.gain,
        signature: item.signature,
        key: item.key,
        clip,
        sourceKind,
        warpedRef,
        options,
        synthFromSmp,
        synthToSmp,
        isFullSongFromZero,
        uncachedWindows: cacheProbe.uncachedWindows,
      });
    }

    const uncachedPreparedCount = preparedTracks.filter((tr) => tr.uncachedWindows > 0).length;

    // On browser WASM CPU, launching 2+ uncached vocal tracks concurrently into one Pyodide + shared ORT
    // pool causes severe playback underruns (vocals drop out after the 4 s opening window) and queue timeouts.
    // Pre-render uncached tracks sequentially into the window cache with live progress, then play gaplessly.
    if (isBrowserNeuralMix && uncachedPreparedCount >= 2) {
      store.pushToast(t('studio.arranger.toastWebMultiTrackPrep', { count: uncachedPreparedCount }), 'info', 4200);
      let activeTrackOrdinal = 0;
      for (const tr of preparedTracks) {
        if (!isCurrent()) return;
        const trackNum = tr.uncachedWindows > 0 ? ++activeTrackOrdinal : activeTrackOrdinal;
        const synthesis = await synthesizeArrangement(
          store,
          tr.clip,
          {
            ...tr.options,
            startSmp: tr.synthFromSmp,
            endSmp: tr.synthToSmp,
            returnControlTrack: tr.isFullSongFromZero,
          },
          isCurrent,
          {
            ...ARRANGER_WEB_PREBUFFER_WINDOW_OPTIONS,
            onProgress: (prog) => {
              if (!isCurrent() || tr.uncachedWindows === 0) return;
              const currentWin = Math.min(
                Math.max(1, prog.totalWindows),
                prog.completedWindows + (prog.completedWindows < prog.totalWindows ? 1 : 0),
              );
              mixPrepLabel.value = t('studio.arranger.ui.prepMixProgress', {
                track: Math.max(1, trackNum),
                tracks: uncachedPreparedCount,
                done: currentWin,
                total: Math.max(1, prog.totalWindows),
              });
            },
          },
        );
        if (!isCurrent()) return;
        if (!synthesis) {
          stopMixPreview();
          return;
        }
        if (tr.isFullSongFromZero && renderSignature(tr.part) === tr.signature) {
          const rendered = buildRenderedVoiceFromSynthesis(tr.signature, tr.clip, tr.sourceKind, tr.warpedRef, synthesis);
          const readyJob: VoiceRenderJob = {
            signature: tr.signature,
            controller: new AbortController(),
            task: Promise.resolve(rendered),
            ready: rendered,
          };
          voiceJobs.set(tr.key, readyJob);
          if (active.value === tr.part) renderedVoice.value = rendered;
        }
        const clipped = clipWindowBufferToPlaybackRange(
          synthesis.audio,
          tr.synthFromSmp,
          boundedStartSmp,
          boundedEndSmp,
          isRange,
          isRange,
        );
        if (clipped) {
          initialStems.push({
            audio: clipped.audio,
            at: Math.max(0, clipped.startSmp / SAMPLE_RATE_HZ - startSec),
            offset: 0,
            gain: ((useAutoGain ? voicePlaybackGain(synthesis.audio) : 1) / Math.sqrt(voiceTrackCount)) * tr.gain,
          });
        }
      }
      mixPrepLabel.value = '';
    } else {
      // Single uncached track (browser or desktop) or local multi-track streaming:
      // Cap concurrent uncached windows at 2 on local engine so every track gets its opening window
      // quickly without 4+ choirs thrashing CPU/RAM simultaneously.
      const streamWinOpts = arrangerStreamWindowOptions();
      let activeWindows = 0;
      const maxParallelWindows = isBrowserNeuralMix ? 1 : 2;
      const slotWaiters: Array<() => void> = [];
      const scheduleWindow = async <T>(task: () => Promise<T>): Promise<T> => {
        if (activeWindows >= maxParallelWindows) {
          await new Promise<void>((resolve) => slotWaiters.push(resolve));
        }
        activeWindows++;
        try {
          return await task();
        } finally {
          activeWindows = Math.max(0, activeWindows - 1);
          const next = slotWaiters.shift();
          if (next) next();
        }
      };

      await Promise.all(preparedTracks.map(async (tr) => {
        let resolveFirstChunk!: () => void;
        let rejectFirstChunk!: (err: unknown) => void;
        let firstSettled = false;
        const firstChunkReady = new Promise<void>((resolve, reject) => {
          resolveFirstChunk = resolve;
          rejectFirstChunk = reject;
        });
        const baseTrackGain = (1 / Math.sqrt(voiceTrackCount)) * tr.gain;
        // Both cached windows and live streamed chunks arrive on the same `'original'` scale,
        // so one unified gain keeps loudness seamless across cached and newly synthesized regions.
        let trackVoiceGain = baseTrackGain;
        let trackGainMeasured = !useAutoGain;
        let emittedToMix = 0;

        const synthPromise = synthesizeArrangement(
          store,
          tr.clip,
          {
            ...tr.options,
            startSmp: tr.synthFromSmp,
            endSmp: tr.synthToSmp,
            returnControlTrack: tr.isFullSongFromZero,
          },
          isCurrent,
          {
            ...streamWinOpts,
            scheduleWindow: preparedTracks.length > 1 ? scheduleWindow : undefined,
            onChunkReady: (chunk) => {
              if (!isCurrent()) return;
              if (!trackGainMeasured) {
                const channels = Array.from({ length: chunk.audio.numberOfChannels }, (_, ch) => chunk.audio.getChannelData(ch));
                const measured = measureVoicePlaybackGain(channels, chunk.audio.sampleRate);
                if (measured !== undefined) {
                  trackVoiceGain = measured * baseTrackGain;
                  trackGainMeasured = true;
                }
              }
              const chunkGain = trackVoiceGain;
              const clipped = clipWindowBufferToPlaybackRange(
                chunk.audio,
                chunk.startSmp,
                boundedStartSmp,
                boundedEndSmp,
                isRange && emittedToMix === 0,
                isRange && chunk.endSmp >= boundedEndSmp,
              );
              if (clipped) {
                const trimLeftSmp = clipped.startSmp - chunk.startSmp;
                const effectiveOverlapSmp = emittedToMix === 0 ? 0 : Math.max(0, chunk.overlapInSmp - trimLeftSmp);
                const stem: PlaybackStem = {
                  audio: clipped.audio,
                  at: Math.max(0, clipped.startSmp / SAMPLE_RATE_HZ - startSec),
                  offset: 0,
                  gain: chunkGain,
                  trackKey: tr.part.id,
                  overlapInSec: effectiveOverlapSmp / SAMPLE_RATE_HZ,
                };
                const isFirstStem = emittedToMix++ === 0;
                if (isFirstStem && !pushLiveStem) initialStems.push(stem);
                else enqueueOrPushStem(stem);
              }
              if (!firstSettled && (clipped || chunk.endSmp >= boundedEndSmp)) {
                firstSettled = true;
                resolveFirstChunk();
              }
            },
          },
        ).then((synthesis) => {
          if (!firstSettled) {
            firstSettled = true;
            resolveFirstChunk();
          }
          if (synthesis && tr.isFullSongFromZero && isCurrent() && renderSignature(tr.part) === tr.signature) {
            const rendered = buildRenderedVoiceFromSynthesis(tr.signature, tr.clip, tr.sourceKind, tr.warpedRef, synthesis);
            const readyJob: VoiceRenderJob = {
              signature: tr.signature,
              controller: new AbortController(),
              task: Promise.resolve(rendered),
              ready: rendered,
            };
            voiceJobs.set(tr.key, readyJob);
            if (active.value === tr.part) renderedVoice.value = rendered;
          }
        }).catch((err) => {
          if (!firstSettled) {
            firstSettled = true;
            rejectFirstChunk(err);
          } else if (isCurrent()) {
            store.pushToast(err instanceof Error ? err.message : t('studio.arranger.toastStreamChunkFailed', { name: tr.part.name }), 'warning');
          }
        });

        backgroundTasks.push(synthPromise);
        await firstChunkReady;
      }));
    }

    if (!isCurrent()) return;
    const duration = (boundedEndSmp - boundedStartSmp) / SAMPLE_RATE_HZ;
    const hasVocalStems = initialStems.length > 0 || backgroundTasks.length > 0;
    const instrumentGainBase = (hasVocalStems ? 0.48 : 1) / Math.sqrt(Math.max(1, instrumentTracks.length));
    const cues = instrumentTracks.flatMap(({ part, gain, cues: trackCues }) => trackCues.map((cue): InstrumentCue => ({
      ...cue,
      volume: cue.volume * instrumentGainBase * gain,
      lane: part.id,
    })));
    if (!initialStems.length && !cues.length) {
      stopMixPreview();
      store.pushToast(isRange ? t('studio.arranger.toastRangeNoPlayable') : t('studio.arranger.toastNoContentAfterCursor'), 'warning');
      return;
    }
    mixState.value = 'starting';
    const cancel = await playInstrumentTimeline(
      context,
      instrument.value,
      cues,
      duration,
      (seconds) => { playheadSmp.value = boundedStartSmp + Math.round(seconds * SAMPLE_RATE_HZ); },
      () => { stopMixPreview({ finalSmp: boundedEndSmp }); },
      isCurrent,
      () => {
        stopMixPreview();
        store.pushToast(t('studio.arranger.toastMixInstFailed'), 'warning');
      },
      initialStems,
      backgroundTasks.length
        ? (pushStem) => {
          pushLiveStem = pushStem;
          while (deferredPushQueue.length) {
            pushStem(deferredPushQueue.shift()!);
          }
        }
        : undefined,
      clampGain(masterGain.value, 1),
      (setter) => { setLiveMixMasterGain = setter; },
    );
    if (!isCurrent()) cancel?.();
    else {
      cancelMix = cancel;
      mixState.value = 'playing';
    }
  } catch (error) {
    if (!isCurrent()) return;
    stopMixPreview();
    store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastMixFailed'), 'warning');
  }
}

function stopVoicePreview(all = false, opts?: { preserveCursor?: boolean; finalSmp?: number }) {
  if (opts?.preserveCursor !== false && voicePlaybackAction === 'audition') {
    if (opts?.finalSmp !== undefined) {
      setPlaybackCursor(opts.finalSmp);
    } else if (store.isPlaying.value) {
      setPlaybackCursor(store.playheadSmp.value);
    }
  }
  const abortInFlight = all || rendering.value === 'audition' || rendering.value === 'syllable';
  if (abortInFlight) {
    voiceRequest?.abort();
    voiceRequest = undefined;
    rendering.value = null;
    abortIdleSharedRenderJobs(voiceJobs, all);
  }
  voicePreviewGeneration++;
  voicePlaybackAction = undefined;
  voicePlaybackSource.value = undefined;
  voicePlaybackPartId.value = undefined;
  store.stopPlayback();
}

const arrangerSendItems = computed<SendAudioMenuItem[]>(() => {
  const noNotes = !timing.value.notes.length || Boolean(rendering.value);
  const items: SendAudioMenuItem[] = [
    {
      id: 'studio',
      label: t('studio.arranger.send.stageCurrent'),
      icon: 'stage',
      disabled: noNotes,
      title: t('studio.arranger.send.stageCurrentTitle', { name: active.value.name }),
    },
  ];
  if (parts.value.length > 1) {
    items.push({
      id: 'studio-all',
      label: t('studio.arranger.send.stageAll'),
      icon: 'layers',
      disabled: Boolean(rendering.value) || !sendableTracks.value.length,
      title: t('studio.arranger.send.stageAllTitle', { count: sendableTracks.value.length }),
    });
  }
  items.push(
    {
      id: 'annotation',
      label: t('studio.arranger.send.annotation'),
      icon: 'timeline',
      dividerBefore: true,
      disabled: noNotes,
      title: t('studio.arranger.send.annotationTitle'),
    },
    {
      id: 'mixer',
      label: t('studio.arranger.send.mixerSingle'),
      icon: 'sliders',
      dividerBefore: true,
      disabled: noNotes,
      title: t('studio.arranger.send.mixerSingleTitle'),
    },
    {
      id: 'mixerA',
      label: t('studio.arranger.send.mixerA'),
      icon: 'sliders',
      badge: 'A',
      disabled: noNotes,
      title: t('studio.arranger.send.mixerATitle'),
    },
    {
      id: 'mixerB',
      label: t('studio.arranger.send.mixerB'),
      icon: 'sliders',
      badge: 'B',
      disabled: noNotes,
      title: t('studio.arranger.send.mixerBTitle'),
    },
    {
      id: 'continuumA',
      label: t('studio.arranger.send.continuumA'),
      icon: 'sliders',
      badge: 'A',
      dividerBefore: true,
      disabled: noNotes,
    },
    {
      id: 'continuumB',
      label: t('studio.arranger.send.continuumB'),
      icon: 'sliders',
      badge: 'B',
      disabled: noNotes,
    },
  );
  return items;
});

function onSelectArrangerSend(id: string) {
  if (id === 'studio-all') {
    void sendArrangementStems();
    return;
  }
  void renderVoice('send', undefined, undefined, id as AudioDestination);
}

async function previewAllVocals(seekSmp?: number) {
  if (mixState.value && !mixRangeActive.value && mixMode.value === 'vocals' && seekSmp === undefined) {
    stopMixPreview();
    return;
  }
  if (
    seekSmp === undefined
    && voicePlaybackSource.value === 'ipa-synth'
    && (store.isPlaying.value || rendering.value === 'audition' || rendering.value === 'syllable')
  ) {
    if (voicePlaybackAction === 'audition' && store.isPlaying.value) setPlaybackCursor(store.playheadSmp.value);
    stopVoicePreview();
    return;
  }
  const vocalParts = parts.value.filter((part) => includedInMix(part) && voiceRowsFor(part).length > 0);
  if (!vocalParts.length) {
    store.pushToast(hasSoloTrack.value ? t('studio.arranger.toastSoloNoVocal') : t('studio.arranger.toastNoActiveVocalShort'), 'warning');
    return;
  }
  if (vocalParts.length === 1 && vocalParts[0] === active.value) {
    await renderVoice('audition', 'ipa-synth', seekSmp);
    return;
  }
  await previewMix(seekSmp, 'vocals');
}

function resolveVoiceAuditionStartSmp(action: VoiceAction, seekSmp: number | undefined, endSmp: number): number {
  if (action !== 'audition') return 0;
  if (seekSmp !== undefined) return Math.max(0, Math.min(seekSmp, Math.max(0, endSmp - 1)));
  const win = resolvePlaybackWindow({
    playhead: cursorSmp.value,
    totalStart: 0,
    totalEnd: Math.max(1, endSmp),
    nearEndTolerance: msToSamples(80),
  });
  if (!win) return 0;
  if (!win.resumed) setPlaybackCursor(win.start);
  return win.start;
}

async function renderVoice(
  action: VoiceAction,
  source?: VocalSourceKind,
  seekSmp?: number,
  sendDestination: AudioDestination = 'studio',
  partOverride?: VoiceDraft,
) {
  const transport = action === 'audition' || action === 'syllable';
  if (
    action === 'audition'
    && seekSmp === undefined
    && voicePlaybackSource.value
    && (source ?? activeEffectiveSourceKind.value) === voicePlaybackSource.value
    && (store.isPlaying.value || rendering.value === 'audition' || rendering.value === 'syllable')
  ) {
    if (voicePlaybackAction === 'audition' && store.isPlaying.value) setPlaybackCursor(store.playheadSmp.value);
    stopVoicePreview();
    return;
  }
  if (rendering.value && (!transport || (rendering.value !== 'audition' && rendering.value !== 'syllable'))) return;
  const part = partOverride ?? active.value;
  const partTimeline = part === active.value ? timing.value : timingForPart(part);
  const partVocalRows = voiceRowsFor(part);
  const hasVoice = partVocalRows.length > 0;
  const needsVoiceCheck = action !== 'send' || hasVoice;
  if (needsVoiceCheck && !compilationIssue(true, part, partTimeline, { allowMissingIpa: true })) {
    if (promptMissingIpaForPart(part)) return;
  }
  const issue = compilationIssue(needsVoiceCheck, part, partTimeline);
  if (issue) {
    store.pushToast(issue, 'warning');
    return;
  }
  const rowIndex = action === 'syllable' ? partVocalRows.findIndex((row) => row.id === activeRowId.value) : -1;
  if (action === 'syllable' && rowIndex < 0) return;
  const trackGain = clampGain(part.gain, 1);
  const monitorGain = transport ? liveVoiceGainFor(part) : trackGain;
  if (transport && monitorGain <= 0) {
    store.pushToast(t('studio.arranger.toastZeroGainMuted'), 'info', 2400);
    return;
  }
  stopInstrumentPreview();
  if (action === 'send') stopMixPreview();
  stopVoicePreview();
  const generation = voicePreviewGeneration;
  const request = new AbortController();
  voiceRequest = request;
  const currentProjectId = store.project.value.id;
  const targetTrack = target.value;
  const renderVoiceId = targetVoiceId.value;
  if (source && part.reconstructedRef) part.useReconstructedPose = source === 'audio-reconstruct';
  const useRecon = Boolean(part.reconstructedRef && (source ? source === 'audio-reconstruct' : part.useReconstructedPose !== false));
  const fromSmp = resolveVoiceAuditionStartSmp(action, seekSmp, partTimeline.endSmp);
  const outSourceKind: VocalSourceKind = useRecon ? 'audio-reconstruct' : 'ipa-synth';
  if (transport) {
    voicePlaybackAction = action;
    voicePlaybackSource.value = outSourceKind;
    voicePlaybackPartId.value = part.id;
  }
  const signature = renderSignature(part);
  const isCurrent = () => alive && !request.signal.aborted && store.project.value.id === currentProjectId
    && parts.value.includes(part) && signature === renderSignature(part);
  const ended = () => {
    if (generation !== voicePreviewGeneration) return;
    if (action === 'audition' && !request.signal.aborted && store.playheadSmp.value > 0) {
      setPlaybackCursor(store.playheadSmp.value);
    }
    voicePlaybackAction = undefined;
    voicePlaybackSource.value = undefined;
    voicePlaybackPartId.value = undefined;
    playheadSmp.value = null;
  };
  rendering.value = action;
  try {
    if (action === 'send') {
      const timeline = timing.value;
      const trackInst = trackInstrument.value;
      const regions = instrumentRegions.value;
      const currentSend = () => isCurrent() && active.value === part && trackInst === trackInstrument.value && regions === instrumentRegions.value;
      const cues = arrangementInstrumentCues(timeline.notes, { startSmp: 0, endSmp: timeline.endSmp }, trackInst, regions, false);
      const hasAcc = cues.length > 0 && (sendDestination === 'studio' || !hasVoice);
      const sendTitle = sendDestination === 'studio'
        ? t('studio.arranger.sendProg.titleSingleStage', { name: part.name })
        : t('studio.arranger.sendProg.titleSingle', { name: part.name });
      const updateSingleProg = (pct: number, detail: string) => {
        const rounded = Math.max(0, Math.min(100, Math.round(pct)));
        stageSendStatus.value = `${rounded}%`;
        sendProgress.value = {
          title: sendTitle,
          percent: rounded,
          detail,
          tracks: [{
            id: part.id,
            name: part.name,
            kind: hasVoice ? 'vocal' : 'instrument',
            status: rounded >= 100 ? 'done' : 'active',
            percent: rounded,
          }],
          cancellable: true,
        };
      };
      const voiceShare = hasVoice ? (hasAcc ? 68 : 86) : 0;
      const accShare = hasAcc ? (hasVoice ? 20 : 86) : 0;
      const packStart = voiceShare + accShare;
      updateSingleProg(0, hasVoice ? t('studio.arranger.statusSynthVocal') : t('studio.arranger.statusRenderAcc'));
      const context = studioAudioContext();
      if (context.state === 'suspended') void context.resume().catch(() => {});
      const rendered = hasVoice
        ? await awaitVoiceRender(part, timeline, renderVoiceId, request.signal, (vp) => {
          const frac = vp.totalWindows > 0 ? vp.completedWindows / vp.totalWindows : 0;
          const detail = vp.totalWindows > 1
            ? t('studio.arranger.sendProg.singleVoiceSeg', {
              done: Math.min(vp.totalWindows, vp.completedWindows + (vp.completedWindows < vp.totalWindows ? 1 : 0)),
              segs: vp.totalWindows,
            })
            : t('studio.arranger.statusSynthVocal');
          updateSingleProg(voiceShare * frac, detail);
        })
        : undefined;
      if (!currentSend() || (hasVoice && !rendered)) return;
      if (sendDestination === 'studio' && rendered && !targetOptions.value.some((option) => option.value === targetTrack)) {
        store.pushToast(t('studio.arranger.toastTargetVoiceChanged'), 'warning');
        return;
      }
      let accompaniment: NonNullable<WorkspaceAudio['arrangement']>['accompaniment'];
      if (hasAcc) {
        updateSingleProg(voiceShare, t('studio.arranger.statusRenderAcc'));
        const label = hasVoice ? t('studio.arranger.accSuffix', { name: part.name }) : part.name;
        const lastCueEnd = Math.max(...cues.map((cue) => cue.at + cue.duration));
        const length = Math.max(timeline.endSmp, Math.ceil((lastCueEnd + 1.35) * SAMPLE_RATE_HZ));
        const audio = await renderInstrumentTimeline(
          trackInst,
          cues.map((cue) => ({ ...cue, volume: cue.volume * (hasVoice ? 0.48 : 1) * trackGain })),
          length,
          SAMPLE_RATE_HZ,
          request.signal,
          (frac) => {
            updateSingleProg(voiceShare + accShare * frac, t('studio.arranger.statusRenderAcc'));
          },
        );
        if (!currentSend()) return;
        const accFile = await audioBufferFileAsync(audio, label, request.signal);
        if (!currentSend()) return;
        accompaniment = { audio, file: accFile, label };
      }
      if (!rendered && !accompaniment) return;
      const prepDetail = sendDestination === 'studio' ? t('studio.arranger.statusPrepStage') : t('studio.arranger.statusSendingAudio');
      updateSingleProg(packStart, prepDetail);
      let gainAdjustedVoice: AudioBuffer | undefined;
      try {
        const sendAutoGain = rendered && synthesisGainMode.value === 'peak' ? voicePlaybackGain(rendered.audio) : 1;
        gainAdjustedVoice = rendered ? scaleAudioBufferCopy(rendered.audio, trackGain * sendAutoGain, true) : undefined;
      } catch (error) {
        if (isMemoryAllocationError(error)) throw new Error(t('studio.arranger.errMemoryBudget'));
        throw error;
      }
      const primaryFile = gainAdjustedVoice
        ? await audioBufferFileAsync(gainAdjustedVoice, part.name, request.signal, (frac) => {
          updateSingleProg(packStart + (98 - packStart) * frac, prepDetail);
        })
        : accompaniment!.file;
      if (!currentSend()) return;
      updateSingleProg(99, prepDetail);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (!currentSend()) return;
      const basePayload: WorkspaceAudio = {
        file: primaryFile,
        renderedAudio: gainAdjustedVoice ?? accompaniment?.audio,
        label: part.name,
        clip: rendered?.clip,
        frames: rendered?.frames,
        m27RowsPa: rendered?.m27RowsPa,
        alignmentText: part.appliedLyrics.trim() || undefined,
        sourceKind: rendered?.sourceKind,
      };
      if (sendDestination === 'studio') {
        sendWorkspaceAudio('studio', {
          ...basePayload,
          stageAudioTrack: rendered ? targetTrack : 'a3',
          arrangement: {
            origin: { clipId: clipId.value, partId: part.id },
            instrument: trackInst,
            regions,
            accompaniment: rendered ? accompaniment : undefined,
          },
          stageOrigin: rendered && stageOriginSnapshot?.projectId === currentProjectId && targetTrack === sourceTrack
            ? stageOriginSnapshot
            : undefined,
        });
      } else {
        sendWorkspaceAudio(sendDestination, basePayload);
      }
      return;
    }
    if (action === 'syllable') {
      const key = `${voiceRenderKey(part)}/${partVocalRows[rowIndex].id}`;
      let cached = syllableAudio.get(key);
      if (cached?.signature !== signature) {
        const ready = voiceJobs.get(voiceRenderKey(part))?.ready;
        const full = ready?.signature === signature ? ready : undefined;
        const result = full ? { clip: full.clip } : compileVoicePart(`arranged-${crypto.randomUUID()}`, renderVoiceId, part, partTimeline);
        if (!result.clip) {
          store.pushToast(result.issue, 'warning');
          return;
        }
        const clip = result.clip;
        if (!full) {
          await applyModelIpaPosesToArrangerClip(clip, part, request.signal);
          if (!isCurrent()) return;
        }
        const syllable = clip.syllables[clip.syllable_order[rowIndex]];
        if (!syllable) return;
        const startSmp = syllable.start_smp;
        const endSmp = syllable.end_smp;
        const partSpeakerWav = !full && voiceRenderMode.value === 'neural'
          ? await resolveSpeakerReferenceAudio(effectivePartSpeakerRefId(part))
          : null;
        if (!isCurrent()) return;
        const audio = full
          ? cropVoicePreview(full.audio, startSmp - clip.start_smp, endSmp - clip.start_smp)
          : await store.synthesizeRange({ ...voiceSynthesisOptions(part, clip, request.signal, partSpeakerWav).options, startSmp, endSmp });
        if (!audio || !isCurrent()) return;
        fadeVoicePreview(audio);
        cached = { signature, audio, startSmp };
        syllableAudio.delete(key);
        syllableAudio.set(key, cached);
        const oldest = syllableAudio.keys().next().value;
        if (syllableAudio.size > 24 && oldest !== undefined) syllableAudio.delete(oldest);
      }
      await store.playAudioBuffer(cached.audio, { gain: monitorGain, voiceAutoGain: synthesisGainMode.value === 'peak', playheadStartSmp: cached.startSmp, onEnded: ended });
      return;
    }
    const readyFull = voiceJobs.get(voiceRenderKey(part))?.ready;
    if (readyFull && readyFull.signature === signature) {
      if (active.value === part) renderedVoice.value = readyFull;
      await store.playAudioBuffer(readyFull.audio, {
        gain: monitorGain,
        voiceAutoGain: synthesisGainMode.value === 'peak',
        offsetSeconds: Math.max(0, fromSmp - readyFull.clip.start_smp) / SAMPLE_RATE_HZ,
        playheadStartSmp: fromSmp,
        onEnded: ended,
      });
      return;
    }

    // Seeking mid-song on an uncached long track: stream directly from `fromSmp` instead of rendering 0..fromSmp first
    if (fromSmp > 0) {
      const prepared = await prepareCompiledVoice(part, partTimeline, renderVoiceId, request.signal, signature);
      if (!prepared || !isCurrent()) return;
      const { clip, partSpeakerWav } = prepared;
      if (fromSmp >= clip.end_smp) {
        store.pushToast(t('studio.arranger.toastNoVocalAfterCursor'), 'warning');
        return;
      }
      const { options } = voiceSynthesisOptions(part, clip, request.signal, partSpeakerWav);
      const streamOpts: PlayAudioOptions = {
        gain: monitorGain,
        voiceAutoGain: synthesisGainMode.value === 'peak',
        playheadStartSmp: Math.max(clip.start_smp, fromSmp),
        onEnded: ended,
        shouldStreamPlay: isCurrent,
      };
      const synthesis = await synthesizeArrangement(
        store,
        clip,
        {
          ...options,
          startSmp: Math.max(clip.start_smp, fromSmp),
          endSmp: clip.end_smp,
          returnControlTrack: false,
          streamPlay: streamOpts,
        },
        isCurrent,
        arrangerStreamWindowOptions(),
      );
      if (!synthesis || !isCurrent()) return;
      if (!store.consumeStreamPlayed(synthesis.audio)) {
        await store.playAudioBuffer(synthesis.audio, {
          gain: monitorGain,
          voiceAutoGain: synthesisGainMode.value === 'peak',
          playheadStartSmp: Math.max(clip.start_smp, fromSmp),
          onEnded: ended,
        });
      }
      return;
    }

    const { job, startsStream } = getVoiceRender(
      part,
      partTimeline,
      renderVoiceId,
      { gain: monitorGain, voiceAutoGain: synthesisGainMode.value === 'peak', playheadStartSmp: fromSmp, onEnded: ended, shouldStreamPlay: isCurrent },
      undefined,
      request.signal,
      true,
    );
    const current = await job.task;
    if (!current || !isCurrent()) return;
    if (active.value === part) renderedVoice.value = current;
    if (!startsStream || !store.consumeStreamPlayed(current.audio)) {
      await store.playAudioBuffer(current.audio, {
        gain: monitorGain,
        voiceAutoGain: synthesisGainMode.value === 'peak',
        offsetSeconds: Math.max(0, fromSmp - current.clip.start_smp) / SAMPLE_RATE_HZ,
        playheadStartSmp: fromSmp,
        onEnded: ended,
      });
    }
  } catch (error) {
    if (alive && !request.signal.aborted) store.pushToast(error instanceof Error ? error.message : t('studio.arranger.toastVocalSynthFailed'), 'warning');
  } finally {
    if (voiceRequest === request) {
      voiceRequest = undefined;
      rendering.value = null;
      stageSendStatus.value = '';
      if (action === 'send') sendProgress.value = null;
      if (transport && !store.isPlaying.value) ended();
    }
  }
}

watch(playbackRowId, (id) => {
  if (id) scrollLeftTableRow(id);
}, { flush: 'post' });

watch(
  () => [store.isPlaying.value, store.playheadSmp.value] as const,
  ([playing, smp]) => {
    if (!instrumentPlaying.value && !mixState.value) {
      playheadSmp.value = playing ? smp : null;
    }
  },
);

const activeReferencePoints = computed(() => {
  if (active.value.referenceF0Points?.length) return active.value.referenceF0Points;
  if (activeId.value === parts.value[0]?.id && importedPitch?.points.length) return importedPitch.points;
  return undefined;
});

watchEffect(() => {
  const part = active.value;
  const rendered = renderedVoice.value;
  const curNotation = notation.value;
  const curBpm = bpm.value;
  publishPanelSnapshot('arranger', {
    partName: part.name,
    tonic: tonic.value,
    bpm: curBpm,
    lyrics: part.lyrics,
    scoreText: eventNotation.value.full,
    endSmp: timing.value.endSmp,
    notes: arrangedNotes.value.map((n) => {
      const row = vocalRows.value[n.rowIdx];
      const beats = Math.max(0.0625, ((n.endSmp - n.startSmp) / SAMPLE_RATE_HZ) * (curBpm / 60));
      return {
        text: n.char || row?.char || '',
        ipa: row?.ipa ?? '',
        midi: n.midi,
        noteLabel: numberedNote(n.midi, tonic.value, beats, n.dynamic, curNotation),
        start_smp: n.startSmp,
        end_smp: n.endSmp,
      };
    }),
    phones: rollPhones.value.map((p) => ({
      ipa: p.ipa,
      start_smp: p.startSmp,
      end_smp: p.endSmp,
    })),
    f0Points: synthF0Overlay.value.points.map((pt) => ({ t_smp: pt.t_smp, f0_hz: pt.f0_hz })),
    audioBuffer: rendered?.audio ?? null,
    poseFrames: rendered?.frames,
    m27RowsPa: rendered?.m27RowsPa,
  });
});

onBeforeUnmount(() => {
  flushProjectArrangementPersist();
  stageBatchRequest?.abort();
  sendProgress.value = null;
  rollToolbarObserver?.disconnect();
  rollToolbarObserver = undefined;
  alive = false;
  pronunciationRequest++;
  stopInstrumentPreview();
  clearTimeout(noteGlowTimeout);
  window.clearTimeout(missingHomophoneTimer);
  window.removeEventListener('vocalcut:project-imported', restoreImportedProject);
  window.removeEventListener('vocalcut:arranger-compiled', onExternalArrangerCompiled);
  window.removeEventListener('vocalcut:arranger-history', onArrangerHistory);
  window.removeEventListener('vocalcut:tour-action', handleArrangerTourAction);
  window.removeEventListener('pointerdown', onWindowPointerDown, true);
  window.removeEventListener('keydown', onArrangerKeyDown);
  window.removeEventListener('beforeunload', onArrangerBeforeUnload);
  stopVoicePreview(true);
});
</script>

<template>
  <section ref="arrangerPanel" class="arranger-panel">
    <!-- Top Command Bar: Transport | Synthesis Engine, IPA Pose & Timbre | Output Actions -->
    <div class="arranger-toolbar" data-tour="arranger-toolbar">
      <div class="toolbar-group toolbar-transport" :inert="!parts.length">
        <button
          type="button"
          class="btn sm primary"
          :disabled="rendering === 'send'"
          :title="t('studio.arranger.ui.mixPlayTitle')"
          @click="previewMix(undefined, 'all')"
        >
          <IconSvg :name="mixState && !mixRangeActive && mixMode === 'all' ? 'stop' : 'play'" :size="13" />
          <span class="lbl-pri">{{ mixState && !mixRangeActive && mixMode === 'all' ? (mixState === 'playing' ? t('studio.arranger.ui.stopMix') : (mixPrepLabel || t('studio.arranger.ui.prepMix'))) : t('studio.arranger.ui.mixPlay') }}</span>
        </button>
        <button
          type="button"
          class="btn sm"
          :class="{ active: voicePlaybackSource === 'ipa-synth' || (Boolean(mixState) && !mixRangeActive && mixMode === 'vocals') }"
          :disabled="rendering === 'send' || !hasEnabledVocalTracks"
          :title="t('studio.arranger.ui.vocalPlayTitle')"
          @click="previewAllVocals()"
        >
          <IconSvg :name="voicePlaybackSource === 'ipa-synth' || (Boolean(mixState) && !mixRangeActive && mixMode === 'vocals') ? 'stop' : 'volume'" :size="13" />
          <span class="lbl-mid">
            {{
              voicePlaybackSource === 'ipa-synth'
                ? (store.isPlaying.value ? t('studio.arranger.ui.stopVocal') : t('studio.arranger.ui.synthesizing'))
                : mixState && !mixRangeActive && mixMode === 'vocals'
                  ? (mixState === 'playing' ? t('studio.arranger.ui.stopVocal') : (mixPrepLabel || t('studio.arranger.ui.synthesizing')))
                  : t('studio.arranger.ui.vocalPlay')
            }}
          </span>
        </button>
        <button
          v-if="active.reconstructedRef || voicePlaybackSource === 'audio-reconstruct'"
          type="button"
          class="btn sm"
          :class="{ active: voicePlaybackSource === 'audio-reconstruct' }"
          :disabled="rendering === 'send'"
          :title="t('studio.arranger.ui.reconRetuneTitle')"
          @click="renderVoice('audition', 'audio-reconstruct')"
        >
          <IconSvg :name="voicePlaybackSource === 'audio-reconstruct' ? 'stop' : 'reconstruct'" :size="13" />
          <span class="lbl-mid">{{ voicePlaybackSource === 'audio-reconstruct' ? (store.isPlaying.value ? t('studio.arranger.ui.stopRecon') : t('studio.arranger.ui.synthesizing')) : t('studio.arranger.ui.reconRetune') }}</span>
        </button>
        <button
          type="button"
          class="btn sm"
          :class="{ active: instrumentPlaying && !playingInstrumentRange }"
          :title="t('studio.arranger.ui.instPlayTitle')"
          @click="previewInstrument()"
        >
          <IconSvg :name="instrumentPlaying && !playingInstrumentRange ? 'stop' : 'piano'" :size="13" />
          <span class="lbl-mid">{{ instrumentPlaying && !playingInstrumentRange ? (instrumentPreparing ? t('studio.arranger.ui.synthesizing') : t('studio.arranger.ui.stopInst')) : t('studio.arranger.ui.instPlay') }}</span>
        </button>
        <CustomSelect
          :model-value="trackInstrument"
          :options="instrumentOptions"
          :disabled="active.locked"
          :aria-label="t('studio.arranger.ui.instTimbreAria')"
          size="sm"
          class="inst-select"
          @update:model-value="selectInstrument"
        />
      </div>

      <span class="toolbar-divider" aria-hidden="true" />

      <div class="toolbar-group toolbar-voice" :inert="!parts.length">
        <VoiceRenderSelect class="arranger-voice-render" />
        <CustomSelect
          v-if="active.reconstructedRef"
          :model-value="activeEffectiveSourceKind"
          :options="poseSourceOptions"
          :disabled="Boolean(rendering)"
          :aria-label="t('studio.arranger.ui.poseSourceAria')"
          :title="t('studio.arranger.ui.poseSourceTitle')"
          size="sm"
          class="pose-source-select"
          @update:model-value="setPoseSource"
        />
        <SpeakerReferenceSelect
          v-if="voiceRenderMode === 'neural' && isVocalTrack"
          :model-value="effectivePartSpeakerRefId(active)"
          :scope-label="t('studio.arranger.ui.trackScopeLabel', { name: active.name })"
          size="sm"
          :disabled="Boolean(rendering) || active.locked"
          class="speaker-ref-select"
          @update:model-value="setPartSpeakerRef(active, $event)"
        />
      </div>

      <span class="toolbar-divider" aria-hidden="true" />

      <div class="toolbar-group toolbar-score" data-tour="arranger-notation" :inert="!parts.length">
        <label class="inline-control" :title="t('studio.arranger.ui.notationTitle')">
          <span class="ctrl-prefix">{{ t('studio.arranger.ui.notation') }}</span>
          <CustomSelect
            :model-value="notation"
            :options="notationOptions"
            :aria-label="t('studio.arranger.ui.notationAria')"
            size="sm"
            class="notation-select"
            @update:model-value="updateNotation"
          />
        </label>
        <label class="inline-control" :title="t('studio.arranger.ui.tonicTitle')">
          <span class="ctrl-prefix">{{ t('studio.arranger.ui.tonic') }}</span>
          <CustomSelect
            :model-value="tonic"
            :options="tonicOptions"
            size="sm"
            class="tonic-control"
            :aria-label="t('studio.arranger.ui.tonic')"
            @update:model-value="updateTonic($event as SongTonic)"
          />
        </label>
        <label class="inline-control" :title="t('studio.arranger.ui.bpmTitle')">
          <span class="ctrl-prefix-bpm">BPM</span>
          <input
            :value="bpm"
            type="number"
            :min="BPM_LIMIT.min"
            :max="BPM_LIMIT.max"
            aria-label="BPM"
            class="inp bpm-control-top mono"
            @change="updateBpm"
          />
        </label>
        <label class="inline-control" :title="t('studio.arranger.ui.meterTitle')">
          <span class="ctrl-prefix">{{ t('studio.arranger.ui.meter') }}</span>
          <CustomSelect
            :model-value="activeMeterKey"
            :options="meterOptions"
            :aria-label="t('studio.arranger.ui.meter')"
            size="sm"
            class="meter-control"
            @update:model-value="updateMeter"
          />
        </label>
      </div>

      <div class="stage-send" data-tour="arranger-send">
        <span v-if="vocalRows.length" class="inline-control target-control" :title="t('studio.arranger.ui.sendTargetTitle')">
          <span class="ctrl-prefix">{{ t('studio.arranger.ui.sendTo') }}</span>
          <CustomSelect v-model="target" :options="targetOptions" size="sm" class="target-select" :aria-label="t('studio.arranger.ui.stageTargetAria')" />
        </span>
        <SendAudioMenu
          :items="arrangerSendItems"
          :disabled="Boolean(rendering) || (!timing.notes.length && !sendableTracks.length)"
          :busy="rendering === 'send'"
          :busy-label="stageSendStatus || t('studio.arranger.ui.sending')"
          size="sm"
          align="right"
          :title="t('studio.arranger.ui.sendMenuTitle')"
          @select="onSelectArrangerSend"
        />
        <input ref="projectInput" type="file" accept=".vcproj,.json" hidden @change="importProjectFile($event.target as HTMLInputElement)" />
        <button type="button" class="btn sm" :title="t('studio.arranger.ui.openProjectTitle')" @click="projectInput?.click()">
          <IconSvg name="folder-open" :size="13" />
          <span class="lbl-sec">{{ t('studio.arranger.ui.openProject') }}</span>
        </button>
        <button type="button" class="btn sm" :disabled="!parts.length" :title="t('studio.arranger.ui.exportTitle')" @click="openArrangerExport">
          <IconSvg name="download" :size="13" />
          <span class="lbl-sec">{{ t('studio.arranger.ui.export') }}</span>
        </button>
        <ModuleGuideButton module-id="arranger" size="sm" class="guide-compact" />
      </div>
    </div>

    <div
      class="arranger-workspace"
      :style="{ '--lyrics-panel-width': lyricsPanelWidth + 'px', '--ipa-column-width': ipaColumnWidth + 'px' }"
    >
      <!-- Left Sidebar: Tracks + Lyrics & Multi-Notation Score -->
      <aside class="lyrics-panel panel" data-tour="arranger-lyrics">
        <div class="tracks-tour-group" data-tour="arranger-tracks">
          <div class="track-actions" :aria-label="t('studio.arranger.ui.trackActionsAria')">
            <input ref="midiInput" type="file" accept=".vcproj,.mid,.midi,.vsqx,.svp" hidden @change="importMidi($event.target as HTMLInputElement)" />
            <button type="button" class="btn sm" :title="t('studio.arranger.ui.importScoreTitle')" @click="midiInput?.click()">
              <IconSvg name="upload" :size="12" />
              <span>{{ t('studio.arranger.ui.importScore') }}</span>
            </button>
            <CustomSelect
              model-value=""
              :options="exampleOptions"
              :disabled="busyLyrics || Boolean(rendering)"
              size="sm"
              :placeholder="t('studio.arranger.ui.loadExample')"
              :aria-label="t('studio.arranger.ui.loadExampleAria')"
              :title="t('studio.arranger.ui.loadExampleTitle')"
              :min-menu-width="236"
              class="example-select"
              @update:model-value="onSelectExample"
            />
            <button type="button" class="btn sm" @click="addVocalPart">
              <IconSvg name="plus" :size="12" />
              <span>{{ t('studio.arranger.ui.newVocal') }}</span>
            </button>
            <button type="button" class="btn sm" @click="addInstrumentPart">
              <IconSvg name="plus" :size="12" />
              <span>{{ t('studio.arranger.ui.newInst') }}</span>
            </button>
          </div>

          <section class="tracks-section" :aria-label="t('studio.arranger.ui.tracksSectionAria')">
            <div class="tracks-header">
              <span class="section-title">{{ t('studio.arranger.ui.tracksCount', { count: parts.length }) }}</span>
              <div v-if="parts.length > 1" class="tracks-header-actions">
                <label class="check-inline">
                  <input v-model="allTracks" type="checkbox" />
                  <span>{{ t('studio.arranger.ui.overlayAll') }}</span>
                </label>
                <button
                  type="button"
                  class="btn xs"
                  :disabled="parts.every((part) => part.locked)"
                  :title="t('studio.arranger.ui.clearAllTracksTitle')"
                  @click="removeAllParts"
                >
                  <IconSvg name="trash" :size="11" />
                  <span>{{ t('studio.arranger.ui.clearAllTracks') }}</span>
                </button>
              </div>
            </div>
            <template v-if="parts.length">
              <div ref="trackList" class="part-strip" role="list" :aria-label="t('studio.arranger.ui.tracksStripAria')">
                <div
                  v-for="row in trackRows"
                  :key="row.part.id"
                  class="track-row"
                  :class="{ active: row.part === active, muted: row.part.muted, soloed: row.part.solo, 'hidden-track': row.part.hidden }"
                  role="listitem"
                >
                  <div v-if="renamingId === row.part.id" class="track-rename-editor">
                    <input
                      v-model="nameDraft"
                      class="inp track-name-input"
                      maxlength="80"
                      :aria-label="t('studio.arranger.ui.trackNameAria')"
                      @keydown="renameKey($event, row.part)"
                      @blur="finishRename(row.part, true)"
                    />
                    <button
                      type="button"
                      class="btn xs primary icon-only"
                      :title="t('studio.arranger.ui.renameConfirmTitle')"
                      :aria-label="t('studio.arranger.ui.renameConfirmTitle')"
                      @mousedown.prevent
                      @click.stop="finishRename(row.part, true, true)"
                    >
                      <IconSvg name="check" :size="11" />
                    </button>
                    <button
                      type="button"
                      class="btn xs icon-only"
                      :title="t('studio.arranger.ui.renameCancelTitle')"
                      :aria-label="t('studio.arranger.ui.renameCancelTitle')"
                      @mousedown.prevent
                      @click.stop="finishRename(row.part, false, true)"
                    >
                      <IconSvg name="close" :size="11" />
                    </button>
                  </div>
                  <template v-else>
                    <button
                      type="button"
                      class="track-select-area"
                      :aria-pressed="row.part === active"
                      :title="[row.label, t('studio.arranger.ui.noteCountShort', { count: row.count }), row.duration, row.type, row.midiInfo, row.part.locked ? t('studio.arranger.ui.locked') : t('studio.arranger.ui.renameHint')].filter(Boolean).join(' · ')"
                      @click="selectPart(row.part)"
                      @dblclick="beginRename(row.part)"
                      @keydown.f2.prevent="beginRename(row.part)"
                    >
                      <span class="part-identity">
                        <i class="part-kind-dot" :style="{ background: row.color }" aria-hidden="true" />
                        <span class="part-label">{{ row.label }}</span>
                      </span>
                      <span class="part-facts">
                        {{ t('studio.arranger.ui.noteCountShort', { count: row.count }) }}<span v-if="row.duration"> · {{ row.duration }}</span> · {{ row.type }}<span v-if="voiceRenderMode === 'neural' && row.part.trackKind !== 'instrument'"> · {{ speakerReferenceLabelById(effectivePartSpeakerRefId(row.part)) }}</span>
                      </span>
                    </button>
                    <div class="track-flags">
                      <button
                        type="button"
                        class="btn xs icon-only"
                        :class="{ active: row.part.hidden }"
                        :aria-pressed="Boolean(row.part.hidden)"
                        :title="row.part.hidden ? t('studio.arranger.ui.showTrackInRoll') : t('studio.arranger.ui.hideTrackInRoll')"
                        :aria-label="row.part.hidden ? t('studio.arranger.ui.showTrackAria') : t('studio.arranger.ui.hideTrackAria')"
                        @click.stop="editArranger(t('studio.arranger.cmdToggleHidden'), () => { row.part.hidden = !row.part.hidden; })"
                      >
                        <IconSvg :name="row.part.hidden ? 'eye-off' : 'eye'" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="btn xs track-flag"
                        :class="{ danger: row.part.muted }"
                        :aria-pressed="Boolean(row.part.muted)"
                        :title="t('studio.arranger.ui.muteTrackTitle')"
                        @click.stop="editArranger(t('studio.arranger.cmdToggleMute'), () => { row.part.muted = !row.part.muted; })"
                      >M</button>
                      <button
                        type="button"
                        class="btn xs track-flag"
                        :class="{ primary: row.part.solo }"
                        :aria-pressed="Boolean(row.part.solo)"
                        :title="t('studio.arranger.ui.soloTrackTitle')"
                        @click.stop="editArranger(t('studio.arranger.cmdToggleSolo'), () => { row.part.solo = !row.part.solo; })"
                      >S</button>
                      <button
                        type="button"
                        class="btn xs track-flag"
                        :class="{ active: row.part.locked }"
                        :aria-pressed="Boolean(row.part.locked)"
                        :title="t('studio.arranger.ui.lockEditTitle')"
                        @click.stop="editArranger(t('studio.arranger.cmdToggleLock'), () => { row.part.locked = !row.part.locked; })"
                      >{{ t('studio.arranger.ui.lockShort') }}</button>
                      <button
                        type="button"
                        class="btn xs icon-only"
                        :disabled="row.part.locked"
                        :title="t('studio.arranger.ui.renameTrackTitle')"
                        :aria-label="t('studio.arranger.ui.renameTrackAria')"
                        @click.stop="beginRename(row.part)"
                      >
                        <IconSvg name="pencil" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="btn xs icon-only"
                        :title="t('studio.arranger.ui.duplicateTrackTitle')"
                        :aria-label="t('studio.arranger.ui.duplicateTrackAria')"
                        @click.stop="duplicatePart(row.part)"
                      >
                        <IconSvg name="copy" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="btn xs icon-only"
                        :disabled="row.part.locked"
                        :title="t('studio.arranger.ui.deleteTrackTitle')"
                        :aria-label="t('studio.arranger.ui.deleteTrackTitle')"
                        @click.stop="removePart(row.part)"
                      >
                        <IconSvg name="trash" :size="11" />
                      </button>
                    </div>
                  </template>
                </div>
              </div>

              <div class="track-gain-row">
                <CompactSlider
                  :label="t('studio.arranger.ui.currentTrackGain')"
                  :model-value="Math.round(sliderVal('track-gain-' + active.id, (active.gain ?? 1) * 100))"
                  :min="0"
                  :max="200"
                  :step="5"
                  :decimals="0"
                  :default-value="100"
                  unit="%"
                  @update:model-value="(v) => { previewSlider('track-gain-' + active.id, v); applyLiveGainPreview(v / 100, undefined); }"
                  @change="commitSlider('track-gain-' + active.id, $event, (v) => editArranger(t('studio.arranger.cmdAdjustGain'), () => { active.gain = v / 100; applyLiveGainPreview(v / 100, undefined); }))"
                />
                <CompactSlider
                  :label="t('studio.arranger.ui.masterGain')"
                  :model-value="Math.round(sliderVal('master-gain', masterGain * 100))"
                  :min="0"
                  :max="200"
                  :step="5"
                  :decimals="0"
                  :default-value="100"
                  unit="%"
                  @update:model-value="(v) => { previewSlider('master-gain', v); applyLiveGainPreview(undefined, v / 100); }"
                  @change="commitSlider('master-gain', $event, (v) => { masterGain = clampGain(v / 100, 1); })"
                />
              </div>

              <div v-if="voiceRenderMode === 'neural' && isVocalTrack" class="track-speaker-row">
                <span class="track-speaker-label">{{ t('studio.arranger.ui.currentTrackSpeaker') }}</span>
                <SpeakerReferenceSelect
                  :model-value="effectivePartSpeakerRefId(active)"
                  :scope-label="t('studio.arranger.ui.trackScopeLabel', { name: active.name })"
                  size="xs"
                  :disabled="Boolean(rendering) || active.locked"
                  class="track-speaker-select"
                  @update:model-value="setPartSpeakerRef(active, $event)"
                />
              </div>
            </template>
            <p v-else class="tracks-empty">{{ t('studio.arranger.ui.noTracksEmpty') }}</p>
          </section>
        </div>

        <audio
          v-if="active.referenceAssetId && sessionMedia.get(active.referenceAssetId)"
          controls
          class="ref-audio-player"
          :src="sessionMedia.get(active.referenceAssetId)?.url"
          :aria-label="t('studio.arranger.ui.origAudioRefAria')"
        />

        <button
          v-if="parts.length"
          type="button"
          class="btn sm lyrics-disclosure"
          :aria-expanded="lyricsOpen"
          aria-controls="arranger-lyric-editors"
          @click="lyricsOpen = !lyricsOpen"
        >
          <IconSvg name="chevron-right" :size="12" class="disclosure-chevron" />
          <span>{{ t('studio.arranger.ui.lyricsScoreHeader') }}</span>
          <small class="mono">{{ activeNotationMeta.shortLabel }}<template v-if="active.rows.length">{{ t('studio.arranger.ui.charCount', { count: active.rows.length }) }}</template></small>
        </button>

        <div v-if="parts.length && lyricsOpen" id="arranger-lyric-editors" class="track-editors" data-tour="arranger-score-box" :inert="active.locked">
          <!-- Lyrics Input -->
          <div class="editor-head">
            <label class="edit-label" for="arranger-lyrics">{{ t('studio.arranger.ui.lyricsLabel') }}</label>
            <div class="editor-head-actions">
              <button
                v-if="active.midiLyrics?.length"
                type="button"
                class="btn xs"
                @click="editArranger(t('studio.arranger.ui.fillMidiLyrics'), () => { active.lyrics = active.midiLyrics!.filter((l) => l.text.trim() !== '-').map((l) => l.text).join(''); })"
              >{{ t('studio.arranger.ui.fillMidiLyrics') }}</button>
              <button
                type="button"
                class="btn xs"
                :disabled="!active.events.length"
                :title="t('studio.arranger.ui.batchFillTitle')"
                @click="openBatchFill"
              >{{ t('studio.arranger.ui.batchFillBtn') }}</button>
              <button
                ref="dictTriggerRef"
                type="button"
                class="btn xs dict-trigger"
                :class="{ active: dictMenuOpen }"
                :aria-expanded="dictMenuOpen"
                :title="dictMenuOpen ? undefined : t('studio.arranger.ui.dictBtnTitle', { name: dictionaryFullName })"
                @click="toggleDictMenu"
              >
                <IconSvg name="book" :size="12" />
                <span>{{ dictionaryLabel }}</span>
                <span v-if="activeUserEntryCount > 0" class="dict-count-pill mono">{{ activeUserEntryCount }}</span>
              </button>
              <button
                type="button"
                class="btn xs"
                :class="{ primary: isLyricsDirty }"
                :disabled="busyLyrics"
                @click="applyLyrics"
              >{{ busyLyrics ? t('studio.arranger.ui.parsing') : t('studio.arranger.ui.parseLyrics') }}</button>
            </div>
          </div>

          <div class="track-lang-bar" role="group" :aria-label="t('studio.arranger.ui.trackLangBarAria')">
            <label class="track-lang-item" :title="t('studio.arranger.ui.lang1Title')">
              <span class="muted">{{ t('studio.arranger.ui.lang1') }}</span>
              <CustomSelect
                :model-value="active.primaryLang ?? 'zh'"
                :options="primaryLangShortOptions"
                size="xs"
                :aria-label="t('studio.arranger.ui.lang1Aria')"
                @update:model-value="setTrackPrimaryLang(String($event))"
              />
            </label>
            <label class="track-lang-item" :title="t('studio.arranger.ui.lang2Title')">
              <span class="muted">{{ t('studio.arranger.ui.lang2') }}</span>
              <CustomSelect
                :model-value="active.secondaryLang ?? ''"
                :options="activeSecondaryLangOptions"
                size="xs"
                :aria-label="t('studio.arranger.ui.lang2Aria')"
                @update:model-value="setTrackSecondaryLang(String($event))"
              />
            </label>
            <label class="track-breath-toggle" :title="t('studio.arranger.ui.breathTitle')">
              <input
                type="checkbox"
                :checked="active.renderBreath !== false"
                @change="setTrackRenderBreath(($event.target as HTMLInputElement).checked)"
              />
              <span>{{ t('studio.arranger.ui.breath') }}</span>
            </label>
          </div>

          <ArrangerFollowText
            id="arranger-lyrics"
            v-model="active.lyrics"
            :rows="3"
            :span="playingLyricSpan"
            :placeholder="t('studio.arranger.ui.lyricsPlaceholder')"
            @apply="applyLyrics"
          />
          <small v-if="activeExampleCredit" class="muted credit-line">
            {{ activeExampleCredit }}
          </small>

          <!-- Multi-Notation Score Input -->
          <div class="editor-head">
            <label class="edit-label" for="arranger-score">
              <span>{{ t('studio.arranger.ui.scoreLabel') }}</span>
              <span class="notation-badge">{{ activeNotationMeta.shortLabel }}</span>
            </label>
            <div class="editor-head-actions">
              <button
                type="button"
                class="btn xs"
                :title="t('studio.arranger.ui.wrapScoreTitle')"
                @click="wrapScoreDraft"
              >{{ t('studio.arranger.ui.wrapScoreBtn') }}</button>
              <button
                type="button"
                class="btn xs"
                :title="t('studio.arranger.ui.copyInlineTitle')"
                @click="copyInlineScore"
              >
                <IconSvg name="copy" :size="11" />
                <span>{{ t('studio.arranger.ui.copyInlineBtn') }}</span>
              </button>
              <button
                type="button"
                class="btn xs"
                :class="{ primary: isScoreDirty }"
                :title="t('studio.arranger.ui.applyScoreTitle')"
                @click="applyScore"
              >{{ t('studio.arranger.ui.applyScoreBtn') }}</button>
              <button
                type="button"
                class="btn xs icon-only"
                :title="t('studio.arranger.ui.scoreHelpTitle')"
                :aria-label="t('studio.arranger.ui.scoreHelpAria')"
                @click="store.openModuleGuide('arranger')"
              >
                <IconSvg name="help" :size="11" />
              </button>
            </div>
          </div>

          <ArrangerFollowText
            id="arranger-score"
            v-model="scoreInput"
            mono
            :span="playingScoreSpan"
            :rows="scoreInput.includes('\n') ? 4 : 2"
            :placeholder="activeNotationMeta.example"
            @apply="applyScore"
          />

          <div class="score-meta-row">
            <span class="muted mono">
              {{ vocalRows.length ? t('studio.arranger.ui.syllablesAndNotes', { vocal: vocalRows.length, total: active.rows.length }) : '' }}{{ t('studio.arranger.ui.notesCount', { count: timing.notes.length }) }}
            </span>
            <span v-if="isScoreDirty" class="dirty-tag">{{ t('studio.arranger.ui.dirtyTag') }}</span>
          </div>

          <div
            v-if="activeMissingSummary.occurrences.length > 0"
            class="missing-ipa-bar"
            role="status"
            :aria-label="t('studio.arranger.ui.missingBarAria')"
          >
            <span class="missing-ipa-count">
              {{ t('studio.arranger.ui.missingSummary', { occ: activeMissingSummary.occurrences.length, chars: activeMissingSummary.groups.length }) }}
            </span>
            <div class="missing-ipa-actions">
              <button
                type="button"
                class="btn xs"
                :title="t('studio.arranger.ui.prevMissingTitle')"
                @click="locateAdjacentMissing(-1)"
              >{{ t('studio.arranger.ui.prevMissing') }}</button>
              <button
                type="button"
                class="btn xs"
                :title="t('studio.arranger.ui.nextMissingTitle')"
                @click="locateAdjacentMissing(1)"
              >{{ t('studio.arranger.ui.nextMissing') }}</button>
              <button
                type="button"
                class="btn xs primary"
                :title="t('studio.arranger.ui.missingAssistTitle')"
                @click="openMissingIpaModal(active)"
              >{{ t('studio.arranger.ui.missingAssist') }}</button>
            </div>
          </div>

          <ReadingLayerFilterBar
            v-if="activePartReadingFilterContext.summary.totalTaggedEntries > 0 || activePartReadingFilterContext.legacyMcpBooks.length > 0"
            compact
            :summary="activePartReadingFilterContext.summary"
            :filter="activePartReadingFilter"
            :book-label="activePartReadingFilterLabel"
            :legacy-count="activePartReadingFilterContext.legacyMcpBooks.length"
            :refreshing="refreshingArrangerTags"
            @update:filter="onUpdateArrangerReadingFilter"
            @refresh-tags="onRefreshArrangerMcpTags"
          />

          <!-- Per-Syllable Lyrics / IPA / Cell Score Table -->
          <div ref="leftTable" class="table-scroll">
            <table class="lyric-table">
              <colgroup>
                <col class="lyric-word-col" />
                <col class="lyric-ipa-col" />
                <col />
                <col class="lyric-lex-col" />
              </colgroup>
              <thead>
                <tr>
                  <th>{{ t('studio.arranger.ui.colCharSyl') }}</th>
                  <th class="ipa-column" translate="no">
                    IPA
                    <SplitPane
                      v-model="ipaColumnWidth"
                      class="ipa-column-handle"
                      direction="vertical"
                      :min="52"
                      :max="170"
                      storage-key="arranger-ipa-column"
                      :default-value="70"
                      :title="t('studio.arranger.ui.resizeIpaColTitle')"
                    />
                  </th>
                  <th>{{ t('studio.arranger.ui.colCharScore', { notation: activeNotationMeta.shortLabel }) }}</th>
                  <th class="col-lex" :title="t('studio.arranger.ui.colLexTitle')">{{ t('studio.arranger.ui.colLex') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, rowIndex) in active.rows"
                  :key="row.id"
                  :data-lyric-row="row.id"
                  :class="{ selected: row.id === activeRowId, 'playing-row': row.id === playbackRowId }"
                  :aria-current="row.id === playbackRowId ? 'true' : undefined"
                  @focusin="selectRow(row.id, row.id === activeRowId ? activeNoteIndex : 0, true)"
                  @click="selectRow(row.id, row.id === activeRowId ? activeNoteIndex : 0, true)"
                >
                  <td>
                    <button
                      type="button"
                      class="word"
                      :data-arranger-syllable-target="row.instrumental ? undefined : ''"
                      :title="row.sourceWord && row.sourceWord !== row.char ? `${row.sourceWord} → ${rowDisplayText(row)}` : rowDisplayText(row)"
                      :aria-label="t('studio.arranger.ui.selectRowAria', { index: rowIndex + 1, text: rowDisplayText(row) })"
                    >
                      {{ rowDisplayText(row) }}
                    </button>
                    <small v-if="row.tone" class="tone mono">{{ row.tone }}</small>
                  </td>
                  <td translate="no">
                    <input
                      v-if="!row.instrumental"
                      :value="row.ipa"
                      class="inp cell-input ipa-input ipa"
                      translate="no"
                      :aria-label="row.char + ' IPA'"
                      :class="{ missing: !row.ipa }"
                      :list="row.choices.length > 1 ? 'arranger-ipa-' + row.id : undefined"
                      :placeholder="t('studio.arranger.missingPlaceholder')"
                      spellcheck="false"
                      @change="updateVoiceControl(row, 'ipa', ($event.target as HTMLInputElement).value, t('studio.arranger.ui.cmdEditIpa'))"
                    />
                    <datalist v-if="row.choices.length > 1" :id="'arranger-ipa-' + row.id">
                      <option
                        v-for="choice in row.choices"
                        :key="choice"
                        :value="choice"
                        :label="arrangerChoiceOptionLabel(row, choice)"
                      />
                    </datalist>
                  </td>
                  <td>
                    <input
                      :value="eventRowScore(row)"
                      class="inp cell-input mono"
                      :class="{ missing: timing.issues.has(row.id) }"
                      spellcheck="false"
                      :title="timing.issues.get(row.id) ?? eventRowScore(row)"
                      :aria-label="t('studio.arranger.ui.charScoreAria', { char: row.char })"
                      :placeholder="t('studio.arranger.unpitchedPlaceholder')"
                      @change="updateRowScore(row, ($event.target as HTMLInputElement).value)"
                      @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                    />
                  </td>
                  <td class="col-lex">
                    <button
                      v-if="!row.instrumental"
                      type="button"
                      class="btn xs icon-only lex-save"
                      :class="{ saved: isRowSavedInLexicon(row) }"
                      :disabled="!row.ipa.trim()"
                      :title="isRowSavedInLexicon(row)
                        ? t('studio.arranger.ui.lexSavedTitle', { char: row.char, ipa: row.ipa })
                        : t('studio.arranger.ui.lexSaveTitle', { char: row.char, ipa: row.ipa })"
                      @click.stop="saveRowToUserLexicon(row)"
                    >
                      <IconSvg name="book" :size="11" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!active.rows.length" class="lyrics-empty">
              {{ t('studio.arranger.ui.emptyTableHint') }} <code class="mono">{{ activeNotationMeta.inlineExample }}</code>
            </p>
          </div>
        </div>
      </aside>

      <SplitPane
        v-model="lyricsPanelWidth"
        direction="vertical"
        :min="310"
        :max="660"
        :default-value="384"
        storage-key="arranger-lyrics-panel"
        :title="t('studio.arranger.ui.resizeSidebarTitle')"
      />

      <!-- Right Main Canvas: Roll Tool Strip + Contextual Bars + Piano Roll + Footer -->
      <div
        ref="rollPanel"
        class="roll-panel panel"
        data-tour="arranger-roll"
        @keydown.delete="deleteRangeKey"
        @scroll.capture.passive="onRollPanelScroll"
      >
        <!-- Single-Row Roll Tool & Phoneme Timing Strip -->
        <div ref="rollToolbarRef" class="roll-edit-toolbar" data-tour="arranger-roll-tools" :inert="!parts.length">
          <div class="seg control-seg roll-tools-seg" role="group" :aria-label="t('studio.arranger.ui.rollToolsAria')">
            <button
              v-for="tool in rollToolButtons"
              :key="tool.id"
              type="button"
              :class="{ active: !lyricPencil && !rangeLyrics && activeRollTool === tool.id }"
              :aria-pressed="!lyricPencil && !rangeLyrics && activeRollTool === tool.id"
              :disabled="(tool.id === 'draw' || tool.id === 'erase') && !arrangedNotes.length"
              :title="tool.title"
              @click="setRollTool(tool.id)"
            >{{ tool.label }}</button>
          </div>

          <template v-if="!rollCollapseExtras">
            <span class="roll-divider" aria-hidden="true" />

            <div class="roll-extras-group">
              <label class="inline-control" :title="t('studio.arranger.ui.snapTitle')">
                <span class="ctrl-prefix">{{ t('studio.arranger.ui.snap') }}</span>
                <CustomSelect
                  :model-value="gridDivision"
                  :options="divisionOptions"
                  :aria-label="t('studio.arranger.ui.snapAria')"
                  size="xs"
                  class="snap-select"
                  @update:model-value="gridDivision = Number($event)"
                />
              </label>

              <label v-if="pencil || lyricPencil" class="check-inline" :title="t('studio.arranger.ui.verticalPitchTitle')">
                <input v-model="pencilChangesPitch" type="checkbox" />
                <span>{{ t('studio.arranger.ui.verticalPitch') }}</span>
              </label>

              <label v-if="parts.length > 1" class="inline-control" :title="t('studio.arranger.ui.refTrackTitle')">
                <span class="ctrl-prefix">{{ t('studio.arranger.ui.refTrack') }}</span>
                <CustomSelect
                  :model-value="referencePart?.id ?? ''"
                  :options="referenceOptions"
                  :aria-label="t('studio.arranger.ui.refTrack')"
                  size="xs"
                  class="ref-part-select"
                  @update:model-value="referencePartId = String($event); allTracks = false"
                />
              </label>

              <template v-if="vocalRows.length">
                <button
                  ref="consLeadTriggerRef"
                  type="button"
                  class="btn xs"
                  :class="{ active: consLeadMenuOpen || activeConsLeadEnabled }"
                  :aria-expanded="consLeadMenuOpen"
                  aria-haspopup="dialog"
                  :title="t('studio.arranger.ui.consLeadTitle')"
                  @click="toggleConsLeadMenu($event)"
                >
                  <IconSvg name="arrow-left" :size="11" />
                  <span>{{ activeConsLeadButtonLabel }}</span>
                </button>

                <button
                  ref="equalizeTriggerRef"
                  type="button"
                  class="btn xs"
                  :class="{ active: equalizeMenuOpen }"
                  :disabled="active.locked || !allEqualizableVocalCount"
                  :aria-expanded="equalizeMenuOpen"
                  aria-haspopup="dialog"
                  :title="t('studio.arranger.ui.equalizeTitle')"
                  @click="toggleEqualizeMenu($event)"
                >
                  <IconSvg name="clock" :size="11" />
                  <span>{{ rangeVocalRowIds.size > 0 ? t('studio.arranger.ui.equalizeRange') : t('studio.arranger.ui.equalize') }}</span>
                </button>

                <button
                  ref="checkedCodaTriggerRef"
                  type="button"
                  class="btn xs"
                  :class="{ active: checkedCodaMenuOpen || activeCheckedCodaEnabled }"
                  :disabled="active.locked || !allEqualizableVocalCount"
                  :aria-expanded="checkedCodaMenuOpen"
                  aria-haspopup="dialog"
                  :title="t('studio.arranger.ui.checkedCodaTitle')"
                  @click="toggleCheckedCodaMenu($event)"
                >
                  <IconSvg name="trim" :size="11" />
                  <span>{{ t('studio.arranger.ui.checkedCoda') }}</span>
                </button>

                <button
                  v-if="restoreExpAvailable"
                  type="button"
                  class="btn xs"
                  :disabled="active.locked"
                  :title="t('studio.arranger.ui.restoreExpTitle')"
                  @click="restoreExperimentIpa"
                >
                  <IconSvg name="undo" :size="11" />
                  <span>{{ rangeVocalRowIds.size > 0 ? t('studio.arranger.ui.restoreExpRange') : t('studio.arranger.cmdRestoreExpIpa') }}</span>
                </button>
              </template>

              <button
                v-if="activeRow?.phoneBoundaries"
                type="button"
                class="btn xs"
                @click="saveRowToUserLexicon(activeRow)"
              >{{ t('studio.arranger.ui.saveRatioToDict', { char: activeRow.char }) }}</button>
            </div>
          </template>

          <button
            v-else
            ref="rollMoreTriggerRef"
            type="button"
            class="btn xs roll-more-trigger"
            :class="{ active: rollMoreOpen }"
            :aria-expanded="rollMoreOpen"
            aria-haspopup="dialog"
            :title="t('studio.arranger.ui.moreTitle')"
            @click="toggleRollMore"
          >
            <IconSvg name="sliders" :size="12" />
            <span class="roll-more-lbl">{{ t('studio.arranger.ui.more') }}</span>
          </button>
        </div>

        <!-- Compact Overflow Popover when Roll Toolbar is narrow -->
        <div
          v-if="rollCollapseExtras && rollMoreOpen"
          ref="rollMorePopoverRef"
          class="roll-more-popover"
          role="dialog"
          :aria-label="t('studio.arranger.ui.rollMoreAria')"
        >
          <div class="roll-more-head">
            <strong>{{ t('studio.arranger.ui.rollMoreTitle') }}</strong>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.ui.closeSettingsAria')" @click="rollMoreOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
          <div class="roll-more-body">
            <div class="roll-more-row">
              <label class="inline-control">
                <span>{{ t('studio.arranger.ui.snap') }}</span>
                <CustomSelect
                  :model-value="gridDivision"
                  :options="divisionOptions"
                  :aria-label="t('studio.arranger.ui.snapAria')"
                  size="xs"
                  @update:model-value="gridDivision = Number($event)"
                />
              </label>
              <label v-if="pencil || lyricPencil" class="check-inline" :title="t('studio.arranger.ui.verticalPitchTitle')">
                <input v-model="pencilChangesPitch" type="checkbox" />
                <span>{{ t('studio.arranger.ui.verticalPitch') }}</span>
              </label>
            </div>

            <label v-if="parts.length > 1" class="roll-more-field">
              <span>{{ t('studio.arranger.ui.refTrack') }}</span>
              <CustomSelect
                :model-value="referencePart?.id ?? ''"
                :options="referenceOptions"
                :aria-label="t('studio.arranger.ui.refTrack')"
                size="xs"
                class="roll-more-full"
                @update:model-value="referencePartId = String($event); allTracks = false"
              />
            </label>

            <template v-if="vocalRows.length">
              <button
                type="button"
                class="btn xs roll-more-full"
                :class="{ active: consLeadMenuOpen || activeConsLeadEnabled }"
                :title="t('studio.arranger.ui.consLeadTitle')"
                @click="toggleConsLeadMenu($event)"
              >
                <IconSvg name="arrow-left" :size="11" />
                <span>{{ activeConsLeadButtonLabel }}</span>
              </button>

              <button
                type="button"
                class="btn xs roll-more-full"
                :class="{ active: equalizeMenuOpen }"
                :disabled="active.locked || !allEqualizableVocalCount"
                @click="toggleEqualizeMenu($event)"
              >
                <IconSvg name="clock" :size="11" />
                <span>{{ rangeVocalRowIds.size > 0 ? t('studio.arranger.ui.equalizeMoreRange') : t('studio.arranger.ui.equalizeMore') }}</span>
              </button>

              <button
                type="button"
                class="btn xs roll-more-full"
                :class="{ active: checkedCodaMenuOpen || activeCheckedCodaEnabled }"
                :disabled="active.locked || !allEqualizableVocalCount"
                :title="t('studio.arranger.ui.checkedCodaTitle')"
                @click="toggleCheckedCodaMenu($event)"
              >
                <IconSvg name="trim" :size="11" />
                <span>{{ t('studio.arranger.ui.checkedCodaMore') }}</span>
              </button>

              <button
                v-if="restoreExpAvailable"
                type="button"
                class="btn xs roll-more-full"
                :disabled="active.locked"
                :title="t('studio.arranger.ui.restoreExpTitle')"
                @click="restoreExperimentIpa"
              >
                <IconSvg name="undo" :size="11" />
                <span>{{ rangeVocalRowIds.size > 0 ? t('studio.arranger.ui.restoreExpRange') : t('studio.arranger.cmdRestoreExpIpa') }}</span>
              </button>
            </template>

            <button
              v-if="activeRow?.phoneBoundaries"
              type="button"
              class="btn xs roll-more-full"
              @click="saveRowToUserLexicon(activeRow)"
            >{{ t('studio.arranger.ui.saveRatioToDict', { char: activeRow.char }) }}</button>
          </div>
        </div>

        <!-- Contextual Lyric-Binding Assistant Strip (only when vocal track has unscored syllables) -->
        <div v-if="hasUnboundLyrics && nextLyric" class="context-bar lyric-assist-bar" data-tour="arranger-lyric-assist" :aria-label="t('studio.arranger.ui.lyricAssistAria')">
          <span class="context-label">
            {{ t('studio.arranger.ui.nextUnbound') }}<b>{{ nextLyric.char }}</b>
            <small class="muted">{{ t('studio.arranger.ui.remainingChars', { count: unboundLyrics.length }) }}</small>
          </span>
          <button
            type="button"
            class="btn xs"
            :class="{ primary: lyricPencil }"
            :aria-pressed="lyricPencil"
            :disabled="active.locked"
            @click="toggleLyricPencil"
          >{{ t('studio.arranger.ui.drawMelodyBtn') }}</button>
          <label
            v-if="lyricPencil"
            class="check-inline"
            :title="t('studio.arranger.ui.verticalPitchAssistTitle')"
          >
            <input v-model="pencilChangesPitch" type="checkbox" />
            <span>{{ t('studio.arranger.ui.verticalPitch') }}</span>
          </label>
          <button
            v-if="trackRows.some((r) => r.count > 0)"
            type="button"
            class="btn xs"
            :class="{ primary: rangeLyrics }"
            :aria-pressed="rangeLyrics"
            :disabled="active.locked"
            :title="referencePart ? t('studio.arranger.ui.boxSelectRefTitle') : t('studio.arranger.ui.boxSelectSelfTitle')"
            @click="toggleRangeLyrics"
          >{{ t('studio.arranger.ui.boxSelectBtn') }}</button>
          <label v-if="referencePart" class="inline-control">
            <span>{{ t('studio.arranger.ui.transpose') }}</span>
            <CustomSelect
              :model-value="fitTranspose"
              :options="[{ value: 0, label: t('studio.arranger.ui.transposeOrig') }, { value: -12, label: t('studio.arranger.ui.transposeOctDown') }, { value: 12, label: t('studio.arranger.ui.transposeOctUp') }]"
              :aria-label="t('studio.arranger.ui.transposeAria')"
              size="xs"
              @update:model-value="fitTranspose = Number($event)"
            />
          </label>
          <button
            v-if="fitSource && !active.events.some((n) => n.lyricId)"
            type="button"
            class="btn xs"
            :disabled="active.locked"
            @click="fitReferenceMelody"
          >{{ referencePart ? t('studio.arranger.ui.autoFitRef') : t('studio.arranger.ui.autoFitSelf') }}</button>
          <span class="muted context-hint">{{ t('studio.arranger.ui.assistHint') }}</span>
        </div>

        <!-- Contextual Selection Action Bar (never hidden in horizontal overflow) -->
        <div v-if="selectedRange" class="context-bar range-bar" data-tour="arranger-range" role="group" :aria-label="t('studio.arranger.ui.rangeBarAria')">
          <span class="context-label" aria-live="polite">{{ t('studio.arranger.ui.rangeSummary', { count: rangeNotes.length }) }}</span>
          <div class="range-group">
            <button type="button" class="btn xs" :disabled="!rangeNotes.length || active.locked" @click="transposeRange(12)">{{ t('studio.arranger.ui.octUp') }}</button>
            <button type="button" class="btn xs" :disabled="!rangeNotes.length || active.locked" @click="transposeRange(1)">{{ t('studio.arranger.ui.stUp') }}</button>
            <button type="button" class="btn xs" :disabled="!rangeNotes.length || active.locked" @click="transposeRange(-1)">{{ t('studio.arranger.ui.stDown') }}</button>
            <button type="button" class="btn xs" :disabled="!rangeNotes.length || active.locked" @click="transposeRange(-12)">{{ t('studio.arranger.ui.octDown') }}</button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: rangeOverlapCount > 0 }"
              :disabled="!rangeOverlapCount || active.locked"
              :title="t('studio.arranger.ui.fixOverlapsTitle')"
              @click="fixRangeOverlaps"
            >{{ rangeOverlapCount > 0 ? t('studio.arranger.ui.fixOverlapsCount', { count: rangeOverlapCount }) : t('studio.arranger.ui.fixOverlaps') }}</button>
          </div>
          <div class="range-group">
            <button
              type="button"
              class="btn xs primary"
              :disabled="!rangeHasEnabledTracks || rendering === 'send'"
              :title="t('studio.arranger.ui.rangeMixTitle')"
              @click="previewSelectionMix('all')"
            >
              <IconSvg :name="mixState && mixRangeActive && mixMode === 'all' ? 'stop' : 'play'" :size="11" />
              <span>{{ mixState && mixRangeActive && mixMode === 'all' ? (mixState === 'playing' ? t('studio.arranger.ui.stopRangeMix') : (mixPrepLabel || t('studio.arranger.ui.synthRange'))) : t('studio.arranger.ui.rangeMix') }}</span>
            </button>
            <button
              type="button"
              class="btn xs"
              :class="{ primary: Boolean(mixState) && mixRangeActive && mixMode === 'vocals' }"
              :disabled="!rangeHasEnabledVocals || rendering === 'send'"
              :title="t('studio.arranger.ui.rangeVocalTitle')"
              @click="previewSelectionMix('vocals')"
            >
              <IconSvg :name="mixState && mixRangeActive && mixMode === 'vocals' ? 'stop' : 'volume'" :size="11" />
              <span>{{ mixState && mixRangeActive && mixMode === 'vocals' ? (mixState === 'playing' ? t('studio.arranger.ui.stopRangeVocal') : (mixPrepLabel || t('studio.arranger.ui.synthRange'))) : t('studio.arranger.ui.rangeVocal') }}</span>
            </button>
          </div>
          <div class="range-group">
            <CustomSelect
              :model-value="rangeInstrument"
              :options="instrumentOptions"
              :aria-label="t('studio.arranger.ui.rangeInstAria')"
              size="xs"
              @update:model-value="rangeInstrument = $event as Instrument"
            />
            <button type="button" class="btn xs" :class="{ primary: instrumentPlaying && playingInstrumentRange }" :disabled="!rangeNotes.length" @click="previewInstrument(true)">
              {{ instrumentPlaying && playingInstrumentRange ? (instrumentPreparing ? t('studio.arranger.ui.synthesizing') : t('studio.arranger.ui.stopRangeInst')) : t('studio.arranger.ui.rangeInst') }}
            </button>
            <button type="button" class="btn xs" :disabled="!rangeNotes.length || active.locked" @click="assignRangeInstrument">{{ t('studio.arranger.ui.applyTimbre') }}</button>
          </div>
          <div v-if="rangeVocalRowIds.size > 0" class="range-group">
            <button
              type="button"
              class="btn xs"
              :class="{ active: equalizeMenuOpen }"
              :disabled="active.locked"
              :title="t('studio.arranger.ui.rangeEqualizeTitle')"
              @click="toggleEqualizeMenu($event)"
            >
              <IconSvg name="clock" :size="11" />
              <span>{{ t('studio.arranger.ui.rangeEqualizeBtn', { count: rangeVocalRowIds.size }) }}</span>
            </button>
            <button
              v-if="restoreExpAvailable"
              type="button"
              class="btn xs"
              :disabled="active.locked"
              :title="t('studio.arranger.ui.restoreExpTitle')"
              @click="restoreExperimentIpa"
            >
              <IconSvg name="undo" :size="11" />
              <span>{{ t('studio.arranger.ui.restoreExpRange') }}</span>
            </button>
          </div>
          <div class="range-group range-right">
            <button
              type="button"
              class="btn xs danger"
              :disabled="!rangeNotes.length || active.locked"
              :title="t('studio.arranger.ui.deleteRangeTitle')"
              @click="deleteRangeNotes"
            >{{ t('studio.arranger.ui.deleteNotes') }}</button>
            <button type="button" class="btn xs" :title="t('studio.arranger.ui.clearRangeTitle')" @click="clearRange">{{ t('studio.arranger.ui.clearRange') }}</button>
          </div>
        </div>

        <!-- Non-blocking Quick-Start Banner when project has no notes/lyrics yet -->
        <div v-if="isTotallyEmpty" class="starter-banner">
          <span>{{ parts.length ? t('studio.arranger.ui.emptyArrHint', { notation: activeNotationMeta.shortLabel }) : t('studio.arranger.ui.emptyNoTracksHint') }}</span>
          <CustomSelect
            model-value=""
            :options="exampleOptions"
            :disabled="busyLyrics || Boolean(rendering)"
            size="xs"
            :placeholder="t('studio.arranger.ui.loadExampleSong')"
            :aria-label="t('studio.arranger.ui.loadExampleSong')"
            :min-menu-width="236"
            @update:model-value="onSelectExample"
          />
          <button type="button" class="btn xs" @click="midiInput?.click()">{{ t('studio.arranger.ui.importMidiSinging') }}</button>
        </div>

        <!-- Vocal-first workflow reminder when active vocal track has no parsed lyrics yet -->
        <div v-if="!isTotallyEmpty && isVocalTrack && !active.rows.length && !active.events.length" class="starter-banner">
          <span>{{ t('studio.arranger.ui.emptyVocalHint') }}</span>
        </div>

        <AlignedPianoRoll
          ref="roll"
          :pencil="parts.length > 0 && (pencil || lyricPencil) && !active.locked"
          :range-lyrics="parts.length > 0 && rangeLyrics && !active.locked"
          :selection-notes="referenceTimeline?.notes ?? (active.hidden ? [] : timing.notes)"
          :vertical-pencil="pencilChangesPitch"
          :style="{ '--note-color': activeColor }"
          :vocal-range="lyricPencil || (isVocalTrack && !timing.notes.some((n) => n.instrumental))"
          :vocal-track="isVocalTrack"
          :ghost-notes="ghostNotes"
          :event-track="true"
          :locked="!parts.length || active.locked"
          :division="gridDivision"
          :beat-map="pencilBeatMap"
          :meters="activeMeters"
          :origin-smp="leadingSmp"
          :pitch-reference="activeReferencePoints"
          :reference-origin="active.referenceF0Points?.length ? -leadingSmp : (initialSourceClip?.start_smp ?? 0) - leadingSmp"
          :synth-f0-points="active.hidden ? [] : synthF0Overlay.points"
          :synth-f0-kind="synthF0Overlay.kind"
          :show-synth-f0="showF0Overlay"
          :pitch-tool="pitchTool"
          :pitch-pins="activePitchPins"
          :tonic="tonic"
          :notation="notation"
          v-model:row-height="rowHeight"
          v-model:key-label-mode="keyLabelMode"
          :notes="active.hidden ? [] : timing.notes"
          :rests="active.hidden ? [] : timing.rests"
          :active-row="activeRowId"
          :active-note="activeNoteIndex"
          :px-per-beat="pixelsPerBeat"
          :beats-per-measure="active.beatsPerMeasure ?? 4"
          :bpm="bpm"
          :end-smp="mixState ? mixEndSmp : visibleEndSmp"
          :lead-pixels="pxLead"
          :playhead-smp="playheadSmp"
          v-model:zoom="zoom"
          :pressed-midi="pressedMidi"
          :has-instruments="hasInstruments"
          :cursor-smp="cursorSmp"
          :selected-range="selectedRange"
          :overlapping-note-ids="overlappingNoteIds"
          :grid-beats="timing.gridBeats"
          :lyric-times="active.hidden ? [] : phonePlan?.syllable_order.map((id, idx) => {
            const row = compiledVocalRows[idx];
            return {
              id,
              rowId: row && !row.breath && !row.clClosure ? row.id : undefined,
              text: phonePlan!.syllables[id].text,
              start: phonePlan!.syllables[id].start_smp,
              end: phonePlan!.syllables[id].end_smp,
              phonationBadge: rowPhonationBadge(row),
              missing: Boolean(row && !row.breath && !row.clClosure && !row.ipa.trim()),
            };
          })"
          :phones="active.hidden ? [] : rollPhones"
          @assign-lyrics="assignSelectedLyrics"
          @create-notes="createNotes"
          @change-event="changeEvent"
          @remove-event="deleteEvent"
          @select="(id, note) => selectRow(id, note, false)"
          @strike="strikeKey"
          @preview-pitch="ringKey"
          @pitch="editPitch"
          @voice-controls="openVoicePopup"
          @phonation-controls="openPhonationPopup"
          @missing-ipa="openMissingIpaModal(active, $event)"
          @transpose="transposeRange"
          @move-range="moveRange"
          @duration="resizeNote"
          @draw-pitch="applyPitchStroke"
          @erase-pitch="erasePitchStroke"
          @cursor="seekPlayback"
          @range="setInstrumentRange"
          @clear-range="clearRange"
          @phone-boundary="editPhoneBoundary"
          @edit-note-lyric="onEditNoteLyric"
          @edit-phone-ipa="onEditPhoneIpa"
          @inline-edit-start="closeVoicePopup"
        />

        <!-- Note / Syllable Micro-Tuning Popover (using CompactSlider for live feedback) -->
        <section
          v-if="voicePopupAnchor && (inspectedNote || (activeRow && !activeRow.instrumental))"
          ref="voicePopup"
          class="voice-popup"
          role="region"
          :aria-label="activeRow ? t('studio.arranger.ui.voicePopupAria') : t('studio.arranger.ui.notePopupAria')"
          :class="{ 'opens-above': voicePopupPosition.above }"
          :style="{ left: voicePopupPosition.left, top: voicePopupPosition.top, '--voice-popup-arrow': voicePopupPosition.arrow }"
        >
          <header class="voice-popup-header">
            <div class="voice-popup-word">
              <b>{{ activeRow?.char || (inspectedNote ? jianpuKeyLabel(inspectedNote.midi, tonic, notation) : '') }}</b>
              <span v-if="activeRow" class="ipa muted" translate="no">[{{ activeRow.ipa }}]</span>
              <span v-if="inspectedNote?.sourcePhones" class="muted" :title="inspectedNote.sourceAlphabet">{{ t('studio.arranger.ui.sourcePhones', { phones: inspectedNote.sourcePhones }) }}</span>
              <span v-if="selectedNotes[activeNoteIndex]" class="mono muted">{{ selectedNotes[activeNoteIndex].hz.toFixed(1) }} Hz</span>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.ui.closePopupAria')" :title="t('studio.arranger.ui.closeEscTitle')" @click="closeVoicePopup">
              <IconSvg name="close" :size="13" />
            </button>
          </header>
          <div class="voice-popup-body" :inert="active.locked">
            <div v-if="inspectedNote" class="expression-fields">
              <CompactSlider
                :label="t('studio.arranger.ui.noteVelocity')"
                :model-value="Math.round(sliderVal('vel-' + inspectedNote.id, inspectedNote.velocity))"
                :min="1"
                :max="127"
                :step="1"
                :decimals="0"
                :default-value="86"
                @update:model-value="previewSlider('vel-' + inspectedNote.id, $event)"
                @change="commitSlider('vel-' + inspectedNote.id, $event, (v) => setVelocity(v))"
              />
              <div v-if="canToggleTremolo" class="voice-popup-articulation">
                <span class="phonation-section-label">{{ t('studio.arranger.ui.pluckArticulation') }}</span>
                <div class="seg control-seg xs" role="group" :aria-label="t('studio.arranger.ui.pluckAria')">
                  <button
                    type="button"
                    :class="{ active: !inspectedNote.tremolo }"
                    :aria-pressed="!inspectedNote.tremolo"
                    @click="setNoteTremolo(false)"
                  >{{ t('studio.arranger.ui.singlePluck') }}</button>
                  <button
                    type="button"
                    :class="{ active: Boolean(inspectedNote.tremolo) }"
                    :aria-pressed="Boolean(inspectedNote.tremolo)"
                    @click="setNoteTremolo(true)"
                  >{{ inspectedNoteInstrument === 'guzheng' ? t('studio.arranger.ui.guzhengTremolo') : t('studio.arranger.ui.pipaTremolo') }}</button>
                </div>
              </div>
            </div>

            <template v-if="activeRow && !activeRow.instrumental">
              <div class="expression-fields">
                <CompactSlider
                  :label="t('studio.arranger.ui.charVibrato')"
                  :model-value="Math.round(sliderVal('vib-' + activeRow.id, activeRow.vibratoCents ?? active.vibratoCents ?? 25))"
                  :min="0"
                  :max="100"
                  :step="1"
                  :decimals="0"
                  :default-value="active.vibratoCents ?? 25"
                  :unit="t('studio.arranger.ui.centsUnit')"
                  @update:model-value="previewSlider('vib-' + activeRow.id, $event)"
                  @change="commitSlider('vib-' + activeRow.id, $event, (v) => updateVoiceControl(activeRow!, 'vibratoCents', v, t('studio.arranger.ui.cmdCharVib')))"
                />
                <CompactSlider
                  :label="t('studio.arranger.ui.charDim')"
                  :model-value="Math.round(sliderVal('dim-' + activeRow.id, activeRow.diminuendo ?? 0))"
                  :min="0"
                  :max="100"
                  :step="1"
                  :decimals="0"
                  :default-value="0"
                  unit="%"
                  @update:model-value="previewSlider('dim-' + activeRow.id, $event)"
                  @change="commitSlider('dim-' + activeRow.id, $event, (v) => updateVoiceControl(activeRow!, 'diminuendo', v, t('studio.arranger.ui.cmdCharDim')))"
                />
              </div>
              <div class="voice-popup-actions">
                <button
                  type="button"
                  class="btn xs primary"
                  :disabled="!canPreviewSyllable"
                  :title="t('studio.arranger.ui.auditionCharTitle')"
                  @click="renderVoice('syllable')"
                >{{ t('studio.arranger.ui.auditionChar') }}</button>
                <button
                  v-if="activeRow.vibratoCents !== undefined"
                  type="button"
                  class="btn xs"
                  @click="updateVoiceControl(activeRow, 'vibratoCents', undefined, t('studio.arranger.ui.cmdResetCharVib'))"
                >{{ t('studio.arranger.ui.vibFollowPhrase') }}</button>
                <button
                  v-if="inspectedNote"
                  type="button"
                  class="btn xs danger popup-del"
                  @click="deleteEvent(inspectedNote.id)"
                >{{ t('studio.arranger.ui.deleteNotes') }}</button>
              </div>
              <details class="voice-popup-phrase" @toggle="positionVoicePopup">
                <summary>{{ t('studio.arranger.ui.phraseExpression') }}</summary>
                <div class="expression-fields">
                  <CompactSlider
                    :label="t('studio.arranger.ui.phraseVibrato')"
                    :model-value="Math.round(sliderVal('pvib-' + active.id, active.vibratoCents ?? 25))"
                    :min="0"
                    :max="100"
                    :step="1"
                    :decimals="0"
                    :default-value="25"
                    :unit="t('studio.arranger.ui.centsUnit')"
                    @update:model-value="previewSlider('pvib-' + active.id, $event)"
                    @change="commitSlider('pvib-' + active.id, $event, (v) => updateVoiceControl(active, 'vibratoCents', v, t('studio.arranger.ui.cmdPhraseVib')))"
                  />
                  <CompactSlider
                    :label="t('studio.arranger.ui.flutter')"
                    :model-value="Math.round(sliderVal('flut-' + active.id, active.flutter ?? 0))"
                    :min="0"
                    :max="100"
                    :step="1"
                    :decimals="0"
                    :default-value="0"
                    unit="%"
                    @update:model-value="previewSlider('flut-' + active.id, $event)"
                    @change="commitSlider('flut-' + active.id, $event, (v) => updateVoiceControl(active, 'flutter', v, t('studio.arranger.ui.cmdFlutter')))"
                  />
                  <CompactSlider
                    :label="t('studio.arranger.ui.shimmer')"
                    :model-value="Math.round(sliderVal('shim-' + active.id, active.shimmer ?? 0))"
                    :min="0"
                    :max="100"
                    :step="1"
                    :decimals="0"
                    :default-value="0"
                    unit="%"
                    @update:model-value="previewSlider('shim-' + active.id, $event)"
                    @change="commitSlider('shim-' + active.id, $event, (v) => updateVoiceControl(active, 'shimmer', v, t('studio.arranger.ui.cmdShimmer')))"
                  />
                </div>
              </details>
            </template>
            <div v-else-if="inspectedNote" class="voice-popup-actions">
              <button type="button" class="btn xs danger" @click="deleteEvent(inspectedNote.id)">{{ t('studio.arranger.ui.deleteThisNote') }}</button>
            </div>
          </div>
        </section>

        <!-- Top Syllable / Phoneme Phonation Micro-Tuning Popover -->
        <section
          v-if="phonationPopupAnchor && activeRow && !activeRow.instrumental && !activeRow.breath"
          ref="phonationPopup"
          class="voice-popup phonation-popup"
          role="region"
          :aria-label="t('studio.arranger.ui.phonationPopupAria')"
          :style="{ left: phonationPopupPosition.left, top: phonationPopupPosition.top, '--voice-popup-arrow': phonationPopupPosition.arrow }"
        >
          <header class="voice-popup-header">
            <div class="voice-popup-word">
              <b>{{ activeRow.char }}</b>
              <span class="ipa muted" translate="no">[{{ activeRow.ipa }}]</span>
              <span v-if="activeRowMedianHz" class="mono muted">{{ activeRowMedianHz.toFixed(1) }} Hz</span>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.ui.closePhonationAria')" :title="t('studio.arranger.ui.closeEscTitle')" @click="closePhonationPopup">
              <IconSvg name="close" :size="13" />
            </button>
          </header>
          <div class="voice-popup-body" :inert="active.locked">
            <div class="phonation-section-label">{{ t('studio.arranger.ui.phonationSection') }}</div>
            <div class="phonation-mode-grid" role="group" :aria-label="t('studio.arranger.ui.charPhonationAria')">
              <button
                v-for="opt in ARRANGER_PHONATION_OPTIONS"
                :key="opt.id"
                type="button"
                class="btn xs"
                :class="{ active: (activeRow.phonation ?? 'modal') === opt.id }"
                :disabled="phonationOptionDisabled(opt.id)"
                :title="phonationOptionTitle(opt.id)"
                @click="setRowPhonation(activeRow, opt.id)"
              >
                <span>{{ opt.label }}</span>
              </button>
            </div>
            <p v-if="activeRowPhonationOutOfRange" class="phonation-range-warn">{{ activeRowPhonationOutOfRange }}</p>
            <p v-else class="phonation-range-hint muted">
              {{ t('studio.arranger.ui.phonationRangeHint', { falsetto: ARRANGER_FALSETTO_MIN_HZ, creaky: ARRANGER_CREAKY_MAX_HZ }) }}
            </p>

            <div v-if="activeRow.phonation && activeRow.phonation !== 'modal'" class="expression-fields">
              <CompactSlider
                :label="t('studio.arranger.ui.phonationStrength')"
                :model-value="Math.round(sliderVal('phb-' + activeRow.id, activeRow.phonationBlend ?? 80))"
                :min="10"
                :max="100"
                :step="5"
                :decimals="0"
                :default-value="80"
                unit="%"
                @update:model-value="previewSlider('phb-' + activeRow.id, $event)"
                @change="commitSlider('phb-' + activeRow.id, $event, (v) => setRowPhonationBlend(activeRow!, v))"
              />
            </div>

            <div class="phonation-section-label">{{ t('studio.arranger.ui.larynxHeight') }}</div>
            <div class="seg control-seg phonation-larynx-seg" role="group" :aria-label="t('studio.arranger.ui.larynxPresetAria')">
              <button
                v-for="preset in LARYNX_PRESETS"
                :key="preset.value"
                type="button"
                :class="{ active: Math.abs((activeRow.larynxHeightCm ?? 0) - preset.value) < 0.15 }"
                @click="setRowLarynxHeight(activeRow, preset.value)"
              >{{ preset.label }}</button>
            </div>
            <div class="expression-fields">
              <CompactSlider
                :label="t('studio.arranger.ui.larynxOffset')"
                :model-value="sliderVal('lh-' + activeRow.id, activeRow.larynxHeightCm ?? 0)"
                :min="ARRANGER_LARYNX_HEIGHT_RANGE.min"
                :max="ARRANGER_LARYNX_HEIGHT_RANGE.max"
                :step="0.1"
                :decimals="1"
                :default-value="0"
                unit="cm"
                @update:model-value="previewSlider('lh-' + activeRow.id, $event)"
                @change="commitSlider('lh-' + activeRow.id, $event, (v) => setRowLarynxHeight(activeRow!, v))"
              />
            </div>

            <div class="voice-popup-actions">
              <button
                type="button"
                class="btn xs primary"
                :disabled="!canPreviewSyllable"
                :title="t('studio.arranger.ui.auditionCharTitle')"
                @click="renderVoice('syllable')"
              >{{ t('studio.arranger.ui.auditionChar') }}</button>
              <button
                v-if="hasCustomArrangerPhonation(activeRow)"
                type="button"
                class="btn xs"
                @click="resetRowPhonation(activeRow)"
              >{{ t('studio.arranger.ui.resetModal') }}</button>
            </div>
          </div>
        </section>

        <!-- Bottom Status & Zoom Footer -->
        <div class="roll-help" data-tour="arranger-footer">
          <div class="roll-legends">
            <button
              type="button"
              class="btn xs f0-legend-toggle"
              :class="{
                active: showF0Overlay,
                'is-actual': showF0Overlay && synthF0Overlay.kind === 'actual',
                'is-preview': showF0Overlay && synthF0Overlay.kind === 'preview',
              }"
              :aria-pressed="showF0Overlay"
              :title="t('studio.arranger.ui.toggleSynthF0Title')"
              @click="showF0Overlay = !showF0Overlay"
            >
              <span class="legend-swatch" aria-hidden="true" />
              <span>{{ synthF0Overlay.kind === 'actual' ? t('studio.arranger.ui.actualSynthF0') : t('studio.arranger.ui.previewQtaF0') }}</span>
            </button>
            <span v-if="activeReferencePoints?.length" class="pitch-ref-label">
              <span class="ref-swatch" aria-hidden="true" />
              <span>{{ active.reconstructedRef ? t('studio.arranger.ui.origAudioF0') : t('studio.arranger.ui.annF0') }}</span>
            </span>
          </div>

          <span class="roll-shortcuts">
            <template v-if="pitchTool === 'draw'">{{ t('studio.arranger.ui.hintDraw') }}</template>
            <template v-else-if="pitchTool === 'erase'">{{ t('studio.arranger.ui.hintErase') }}</template>
            <template v-else-if="pencil">{{ t('studio.arranger.ui.hintPencil') }}</template>
            <template v-else-if="pitchTool === 'range'">{{ t('studio.arranger.ui.hintRange') }}</template>
            <template v-else>{{ t('studio.arranger.ui.hintDefault') }}</template>
          </span>

          <div class="footer-zooms">
            <div v-if="vocalRows.length" class="zoom-slider-item" :title="t('studio.arranger.ui.dampingTitle')">
              <CompactSlider
                :label="t('studio.arranger.ui.dampingLabel')"
                :model-value="sliderVal('damping-' + active.id, dampingRate)"
                :min="PORTAMENTO_RATE.min"
                :max="PORTAMENTO_RATE.max"
                :step="1"
                :decimals="0"
                :default-value="PORTAMENTO_RATE.initial"
                unit="s⁻¹"
                @update:model-value="previewSlider('damping-' + active.id, $event)"
                @change="commitSlider('damping-' + active.id, $event, (v) => updateVoiceControl(active, 'dampingRate', v, t('studio.arranger.ui.cmdDamping')))"
              />
            </div>
            <div class="zoom-slider-item">
              <CompactSlider
                :label="t('studio.arranger.ui.zoomH')"
                :model-value="Math.round(zoom * 100)"
                :min="30"
                :max="1200"
                :step="5"
                :decimals="0"
                :default-value="125"
                unit="%"
                @update:model-value="zoom = $event / 100"
              />
            </div>
            <div class="zoom-slider-item">
              <CompactSlider
                :label="t('studio.arranger.ui.zoomV')"
                :model-value="rowHeight"
                :min="14"
                :max="42"
                :step="1"
                :decimals="0"
                :default-value="24"
                unit="px"
                @update:model-value="rowHeight = $event"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Teleported Multi-Language Dictionary Popover (never clipped by sidebar scroll) -->
    <Teleport to="body">
      <div
        v-if="dictMenuOpen"
        ref="dictPopoverRef"
        class="dict-popover panel"
        role="dialog"
        :aria-label="t('studio.arranger.dictMenu.title')"
        :style="{ left: dictMenuPos.left, top: dictMenuPos.top }"
      >
        <div class="dict-pop-head">
          <strong>{{ t('studio.arranger.dictMenu.title') }}</strong>
          <div class="dict-pop-actions">
            <button
              type="button"
              class="btn xs"
              :title="t('studio.arranger.dictMenu.manageTitle')"
              @click="dictMenuOpen = false; openPronunciationDictionaryManager(activeDictionaryId)"
            >
              <IconSvg name="external-link" :size="11" />
              <span>{{ t('studio.arranger.dictMenu.manage') }}</span>
            </button>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.dictMenu.closeAria')" @click="dictMenuOpen = false">
              <IconSvg name="close" :size="11" />
            </button>
          </div>
        </div>
        <div v-if="pinnedQuickDictionaries.length" class="dict-pinned-sec">
          <span class="dict-pinned-label">{{ t('studio.arranger.dictMenu.pinnedLabel') }}</span>
          <div class="dict-pinned-chips">
            <button
              v-for="item in pinnedQuickDictionaries"
              :key="item.id"
              type="button"
              class="btn xs"
              :class="{ active: activeDictionaryId === item.id }"
              @click="onStandardChange(item.id)"
            >{{ item.name }}</button>
          </div>
        </div>
        <label class="dict-field">
          <span>{{ t('studio.arranger.dictMenu.trackDict') }}</span>
          <CustomSelect
            :model-value="activeDictionaryId"
            :options="arrangerDictionaryOptions"
            :min-menu-width="296"
            size="sm"
            searchable
            :search-placeholder="t('studio.arranger.dictMenu.trackDictSearch')"
            :aria-label="t('studio.arranger.dictMenu.trackDictAria')"
            @update:model-value="onStandardChange"
          />
        </label>
        <label class="dict-check">
          <input
            type="checkbox"
            :checked="dictionaryPrefs.zhUsePersonal"
            @change="onDictionaryPrefChange({ zhUsePersonal: ($event.target as HTMLInputElement).checked })"
          />
          <span>{{ t('studio.arranger.dictMenu.zhPersonalFirst') }}</span>
        </label>
        <label class="dict-field">
          <span>{{ t('studio.arranger.dictMenu.enCmu') }}</span>
          <CustomSelect
            :model-value="enDictionarySelectValue"
            class="dict-select"
            size="sm"
            :aria-label="t('studio.arranger.dictMenu.enAria')"
            :options="enDictionaryOptions"
            @update:model-value="onEnDictionaryChange(String($event))"
          />
        </label>
        <label class="dict-field">
          <span>{{ t('studio.arranger.dictMenu.jaMfa') }}</span>
          <CustomSelect
            :model-value="jaDictionarySelectValue"
            class="dict-select"
            size="sm"
            :aria-label="t('studio.arranger.dictMenu.jaAria')"
            :options="jaDictionaryOptions"
            @update:model-value="onJaDictionaryChange(String($event))"
          />
        </label>
        <label class="dict-field">
          <span class="dict-field-head">
            <span>{{ t('studio.arranger.dictMenu.ltcLabel') }}</span>
            <button
              v-if="activeDictionaryId !== routedLanguageDictionaryId('ltc')"
              type="button"
              class="btn xs"
              @click="onStandardChange(routedLanguageDictionaryId('ltc'))"
            >{{ t('studio.arranger.dictMenu.applyToTrack') }}</button>
          </span>
          <CustomSelect
            :model-value="routedLanguageDictionaryId('ltc')"
            class="dict-select"
            size="sm"
            searchable
            :search-placeholder="t('studio.arranger.dictMenu.ltcSearch')"
            :aria-label="t('studio.arranger.dictMenu.ltcAria')"
            :options="ltcDictionaryOptions"
            @update:model-value="onLtcDictionaryPrefChange(String($event))"
          />
        </label>
        <label class="dict-field">
          <span class="dict-field-head">
            <span>{{ t('studio.arranger.dictMenu.dialectLabel') }}</span>
            <button
              v-if="activeDictionaryId !== selectedDialectDictionaryId"
              type="button"
              class="btn xs"
              @click="onStandardChange(selectedDialectDictionaryId)"
            >{{ t('studio.arranger.dictMenu.applyToTrack') }}</button>
          </span>
          <CustomSelect
            :model-value="selectedDialectDictionaryId"
            class="dict-select"
            :min-menu-width="296"
            size="sm"
            searchable
            :search-placeholder="t('studio.arranger.dictMenu.dialectSearch')"
            :aria-label="t('studio.arranger.dictMenu.dialectAria')"
            :options="arrangerDialectOptions"
            @update:model-value="onDialectDictionaryPrefChange(String($event))"
          />
        </label>
        <label class="dict-field">
          <span class="dict-field-head">
            <span>{{ t('studio.arranger.dictMenu.personalBook', { count: activeUserEntryCount }) }}</span>
            <button
              v-if="activeDictionaryId !== activeUserLexiconBook.id"
              type="button"
              class="btn xs"
              @click="onStandardChange(activeUserLexiconBook.id)"
            >{{ t('studio.arranger.dictMenu.applyToTrack') }}</button>
          </span>
          <CustomSelect
            :model-value="activeUserLexiconBook.id"
            class="dict-select"
            size="sm"
            :aria-label="t('studio.arranger.dictMenu.personalBookAria')"
            :options="personalOverrideBookOptions"
            @update:model-value="onActiveBookPrefChange(String($event))"
          />
        </label>
      </div>
    </Teleport>

    <!-- Teleported Phoneme Duration Equalization Popover -->
    <Teleport to="body">
      <div
        v-if="equalizeMenuOpen"
        ref="equalizePopoverRef"
        class="equalize-popover panel"
        role="dialog"
        :aria-label="t('studio.arranger.eq.title')"
        :style="{ left: equalizeMenuPos.left, top: equalizeMenuPos.top }"
      >
        <div class="equalize-pop-head">
          <strong>{{ t('studio.arranger.eq.title') }}</strong>
          <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.eq.closeAria')" @click="equalizeMenuOpen = false">
            <IconSvg name="close" :size="11" />
          </button>
        </div>

        <div class="equalize-scope-row">
          <span class="equalize-sec-label">{{ t('studio.arranger.eq.scope') }}</span>
          <div v-if="rangeVocalRowIds.size > 0" class="seg control-seg xs" role="group" :aria-label="t('studio.arranger.eq.scopeAria')">
            <button
              type="button"
              :class="{ active: effectiveEqualizeScope === 'range' }"
              :aria-pressed="effectiveEqualizeScope === 'range'"
              @click="equalizeScope = 'range'"
            >{{ t('studio.arranger.eq.scopeRangeBtn', { count: rangeVocalRowIds.size }) }}</button>
            <button
              type="button"
              :class="{ active: effectiveEqualizeScope === 'all' }"
              :aria-pressed="effectiveEqualizeScope === 'all'"
              @click="equalizeScope = 'all'"
            >{{ t('studio.arranger.eq.scopeTrackBtn', { count: allEqualizableVocalCount }) }}</button>
          </div>
          <span v-else class="equalize-scope-note">
            {{ t('studio.arranger.eq.scopeTrackNote', { count: allEqualizableVocalCount }) }}
          </span>
        </div>

        <div class="equalize-exclude-group" role="group" :aria-label="t('studio.arranger.eq.excludeAria')">
          <span class="equalize-sec-label">{{ t('studio.arranger.eq.excludeLabel') }}</span>
          <label class="equalize-check">
            <input v-model="equalizeExclude.excludeStops" type="checkbox" />
            <span>{{ t('studio.arranger.eq.stopExamples') }}</span>
          </label>
          <label class="equalize-check">
            <input v-model="equalizeExclude.excludeFricatives" type="checkbox" />
            <span>{{ t('studio.arranger.eq.fricExamples') }}</span>
          </label>
          <label class="equalize-check">
            <input v-model="equalizeExclude.excludeAffricates" type="checkbox" />
            <span>{{ t('studio.arranger.eq.affricExamples') }}</span>
          </label>
        </div>

        <p class="equalize-hint">
          {{ t('studio.arranger.eq.hint') }}
        </p>

        <div class="equalize-actions">
          <button
            v-if="targetEqualizeHasOverrides"
            type="button"
            class="btn xs"
            :disabled="active.locked"
            @click="resetEqualizePhoneDurations"
          >{{ t('studio.arranger.eq.resetBtn') }}</button>
          <button
            type="button"
            class="btn xs primary"
            :disabled="active.locked || targetEqualizeCount === 0"
            @click="applyEqualizePhoneDurations"
          >{{ t('studio.arranger.eq.applyBtn', { count: targetEqualizeCount }) }}</button>
        </div>
      </div>
    </Teleport>

    <!-- Teleported Checked-Tone Stop Coda Policy Popover -->
    <Teleport to="body">
      <div
        v-if="checkedCodaMenuOpen"
        ref="checkedCodaPopoverRef"
        class="equalize-popover checked-coda-popover panel"
        role="dialog"
        :aria-label="t('studio.arranger.coda.title')"
        :style="{ left: checkedCodaMenuPos.left, top: checkedCodaMenuPos.top }"
      >
        <div class="equalize-pop-head">
          <strong>{{ t('studio.arranger.coda.title') }}</strong>
          <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.coda.closeAria')" @click="checkedCodaMenuOpen = false">
            <IconSvg name="close" :size="11" />
          </button>
        </div>

        <div class="equalize-scope-row">
          <span class="equalize-sec-label">{{ t('studio.arranger.coda.presetsLabel') }}</span>
          <div class="seg control-seg xs checked-coda-presets" role="group" :aria-label="t('studio.arranger.coda.presetsAria')">
            <button
              type="button"
              :class="{ active: activeCheckedCodaPreset === 'default' }"
              :aria-pressed="activeCheckedCodaPreset === 'default'"
              :disabled="active.locked"
              @click="applyCheckedCodaPreset('default')"
            >{{ t('studio.arranger.coda.presetDefault') }}</button>
            <button
              type="button"
              :class="{ active: activeCheckedCodaPreset === 'singing_smooth' }"
              :aria-pressed="activeCheckedCodaPreset === 'singing_smooth'"
              :disabled="active.locked"
              @click="applyCheckedCodaPreset('singing_smooth')"
            >{{ t('studio.arranger.coda.presetSinging') }}</button>
            <button
              type="button"
              :class="{ active: activeCheckedCodaPreset === 'omit_all' }"
              :aria-pressed="activeCheckedCodaPreset === 'omit_all'"
              :disabled="active.locked"
              @click="applyCheckedCodaPreset('omit_all')"
            >{{ t('studio.arranger.coda.presetOmitAll') }}</button>
          </div>
        </div>

        <div class="checked-coda-summary">
          <template v-if="activeCheckedCodaSummary.totalChecked > 0">
            {{ t('studio.arranger.coda.summaryActive', {
              total: activeCheckedCodaSummary.totalChecked,
              omitted: activeCheckedCodaSummary.omitted,
              released: activeCheckedCodaSummary.released,
              kept: activeCheckedCodaSummary.kept,
            }) }}
          </template>
          <template v-else>
            {{ t('studio.arranger.coda.summaryEmpty') }}
          </template>
        </div>

        <div class="checked-coda-section">
          <span class="equalize-sec-label">{{ t('studio.arranger.coda.beforeConsLabel') }}</span>
          <CustomSelect
            :model-value="activeCheckedCodaPolicy.beforeConsonant"
            :options="checkedCodaBeforeConsonantOptions"
            :aria-label="t('studio.arranger.coda.beforeConsAria')"
            size="xs"
            class="checked-coda-select"
            :disabled="active.locked"
            @update:model-value="patchCheckedCodaPolicy({ beforeConsonant: String($event) as CheckedCodaBeforeConsonantMode })"
          />
          <div v-if="activeCheckedCodaPolicy.beforeConsonant === 'omit_selected'" class="checked-coda-subchecks">
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.consonantFilter.obstruents"
                :disabled="active.locked"
                @change="patchCheckedCodaConsonantFilter({ obstruents: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.filterObstruents') }}</span>
            </label>
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.consonantFilter.fricatives"
                :disabled="active.locked"
                @change="patchCheckedCodaConsonantFilter({ fricatives: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.filterFricatives') }}</span>
            </label>
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.consonantFilter.sonorants"
                :disabled="active.locked"
                @change="patchCheckedCodaConsonantFilter({ sonorants: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.filterSonorants') }}</span>
            </label>
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.consonantFilter.homorganicOnly"
                :disabled="active.locked"
                @change="patchCheckedCodaConsonantFilter({ homorganicOnly: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.filterHomorganic') }}</span>
            </label>
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="Boolean(activeCheckedCodaPolicy.consonantFilter.keepHomorganic)"
                :disabled="active.locked"
                @change="patchCheckedCodaConsonantFilter({ keepHomorganic: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.filterKeepHomorganic') }}</span>
            </label>
          </div>
        </div>

        <div class="checked-coda-section">
          <span class="equalize-sec-label">{{ t('studio.arranger.coda.beforeVowelLabel') }}</span>
          <CustomSelect
            :model-value="activeCheckedCodaPolicy.beforeVowel"
            :options="checkedCodaBeforeVowelOptions"
            :aria-label="t('studio.arranger.coda.beforeVowelAria')"
            size="xs"
            class="checked-coda-select"
            :disabled="active.locked"
            @update:model-value="patchCheckedCodaPolicy({ beforeVowel: String($event) as CheckedCodaAction })"
          />
          <label v-if="activeCheckedCodaPolicy.beforeVowel !== 'keep'" class="equalize-check checked-coda-indent">
            <input
              type="checkbox"
              :checked="activeCheckedCodaPolicy.treatGlottalOnsetAsVowel"
              :disabled="active.locked"
              @change="patchCheckedCodaPolicy({ treatGlottalOnsetAsVowel: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.coda.treatGlottalOnset') }}</span>
          </label>
        </div>

        <div class="checked-coda-section">
          <span class="equalize-sec-label">{{ t('studio.arranger.coda.beforePauseLabel') }}</span>
          <CustomSelect
            :model-value="activeCheckedCodaPolicy.beforePause"
            :options="checkedCodaBeforePauseOptions"
            :aria-label="t('studio.arranger.coda.beforePauseAria')"
            size="xs"
            class="checked-coda-select"
            :disabled="active.locked"
            @update:model-value="patchCheckedCodaPolicy({ beforePause: String($event) as CheckedCodaAction })"
          />
        </div>

        <div class="checked-coda-targets" role="group" :aria-label="t('studio.arranger.coda.targetsAria')">
          <span class="equalize-sec-label">{{ t('studio.arranger.coda.targetsLabel') }}</span>
          <div class="checked-coda-inline-checks">
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.applyOralStops"
                :disabled="active.locked"
                @change="patchCheckedCodaPolicy({ applyOralStops: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.targetOral') }}</span>
            </label>
            <label class="equalize-check">
              <input
                type="checkbox"
                :checked="activeCheckedCodaPolicy.applyGlottalStop"
                :disabled="active.locked"
                @change="patchCheckedCodaPolicy({ applyGlottalStop: ($event.target as HTMLInputElement).checked })"
              />
              <span>{{ t('studio.arranger.coda.targetGlottal') }}</span>
            </label>
          </div>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeCheckedCodaPolicy.includeNonCheckedStops"
              :disabled="active.locked"
              @change="patchCheckedCodaPolicy({ includeNonCheckedStops: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.coda.includeNonChecked') }}</span>
          </label>
        </div>

        <p class="equalize-hint">
          {{ t('studio.arranger.coda.hint') }}
        </p>

        <div class="equalize-actions">
          <button
            v-if="activeCheckedCodaEnabled"
            type="button"
            class="btn xs"
            :disabled="active.locked"
            @click="applyCheckedCodaPreset('default')"
          >{{ t('studio.arranger.coda.resetBtn') }}</button>
          <button
            type="button"
            class="btn xs primary"
            @click="checkedCodaMenuOpen = false"
          >{{ t('studio.arranger.coda.doneBtn') }}</button>
        </div>
      </div>
    </Teleport>

    <!-- Teleported Consonant Pre-Beat Policy Popover -->
    <Teleport to="body">
      <div
        v-if="consLeadMenuOpen"
        ref="consLeadPopoverRef"
        class="equalize-popover cons-lead-popover panel"
        role="dialog"
        :aria-label="t('studio.arranger.lead.title')"
        :style="{ left: consLeadMenuPos.left, top: consLeadMenuPos.top }"
      >
        <div class="equalize-pop-head">
          <strong>{{ t('studio.arranger.lead.title') }}</strong>
          <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.lead.closeAria')" @click="consLeadMenuOpen = false">
            <IconSvg name="close" :size="11" />
          </button>
        </div>

        <div class="equalize-scope-row">
          <span class="equalize-sec-label">{{ t('studio.arranger.lead.presetsLabel') }}</span>
          <div class="cons-lead-presets" role="group" :aria-label="t('studio.arranger.lead.presetsAria')">
            <button
              type="button"
              class="btn xs"
              :class="{ active: activeConsLeadPreset === 'off' }"
              :aria-pressed="activeConsLeadPreset === 'off'"
              :disabled="active.locked"
              @click="applyConsLeadPreset('off')"
            >{{ t('studio.arranger.lead.presetOff') }}</button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: activeConsLeadPreset === 'voiceless' }"
              :aria-pressed="activeConsLeadPreset === 'voiceless'"
              :disabled="active.locked"
              @click="applyConsLeadPreset('voiceless')"
            >{{ t('studio.arranger.lead.presetVoiceless') }}</button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: activeConsLeadPreset === 'voiceless_voiced_stops' }"
              :aria-pressed="activeConsLeadPreset === 'voiceless_voiced_stops'"
              :disabled="active.locked"
              @click="applyConsLeadPreset('voiceless_voiced_stops')"
            >{{ t('studio.arranger.lead.presetVoicelessVoicedStops') }}</button>
            <button
              type="button"
              class="btn xs"
              :class="{ active: activeConsLeadPreset === 'all_consonants' }"
              :aria-pressed="activeConsLeadPreset === 'all_consonants'"
              :disabled="active.locked"
              @click="applyConsLeadPreset('all_consonants')"
            >{{ t('studio.arranger.lead.presetAllConsonants') }}</button>
          </div>
        </div>

        <div class="checked-coda-summary">
          <template v-if="activeConsLeadSummary.totalWithOnset === 0">
            {{ t('studio.arranger.lead.summaryEmpty') }}
          </template>
          <template v-else-if="!activeConsLeadEnabled">
            {{ t('studio.arranger.lead.summaryOff', { total: activeConsLeadSummary.totalWithOnset }) }}
          </template>
          <template v-else>
            {{ t('studio.arranger.lead.summaryActive', {
              total: activeConsLeadSummary.totalWithOnset,
              preBeat: activeConsLeadSummary.preBeatSyllables,
              onBeat: activeConsLeadSummary.onBeatSyllables,
            }) }}
          </template>
        </div>

        <div class="checked-coda-section" role="group" :aria-label="t('studio.arranger.lead.voicelessGroupAria')">
          <span class="equalize-sec-label">{{ t('studio.arranger.lead.voicelessGroup') }}</span>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicelessStops"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicelessStops: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicelessStops') }}</span>
          </label>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicelessFricatives"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicelessFricatives: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicelessFricatives') }}</span>
          </label>
        </div>

        <div class="checked-coda-section" role="group" :aria-label="t('studio.arranger.lead.voicedGroupAria')">
          <span class="equalize-sec-label">{{ t('studio.arranger.lead.voicedGroup') }}</span>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicedStops"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicedStops: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicedStops') }}</span>
          </label>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicedAffricates"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicedAffricates: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicedAffricates') }}</span>
          </label>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicedFricatives"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicedFricatives: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicedFricatives') }}</span>
          </label>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.voicedSonorants"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ voicedSonorants: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classVoicedSonorants') }}</span>
          </label>
          <label class="equalize-check">
            <input
              type="checkbox"
              :checked="activeConsLeadPolicy.medials"
              :disabled="active.locked"
              @change="patchConsLeadPolicy({ medials: ($event.target as HTMLInputElement).checked })"
            />
            <span>{{ t('studio.arranger.lead.classMedials') }}</span>
          </label>
        </div>

        <p class="equalize-hint">
          {{ t('studio.arranger.lead.hint') }}
        </p>

        <div class="equalize-actions">
          <button
            v-if="activeConsLeadPreset !== 'voiceless'"
            type="button"
            class="btn xs"
            :disabled="active.locked"
            @click="applyConsLeadPreset('voiceless')"
          >{{ t('studio.arranger.lead.resetBtn') }}</button>
          <button
            type="button"
            class="btn xs primary"
            @click="consLeadMenuOpen = false"
          >{{ t('studio.arranger.lead.doneBtn') }}</button>
        </div>
      </div>
    </Teleport>

    <!-- Teleported Standard Modal for MIDI Import Confirmation -->
    <Teleport to="body">
      <div v-if="pendingMidi" class="export-modal-mask" role="dialog" aria-modal="true" :aria-label="t('studio.arranger.midiModal.aria')" @click.self="pendingMidi = undefined">
        <div class="export-modal-card midi-modal-card">
          <div class="midi-modal-head">
            <div>
              <h3>{{ t('studio.arranger.midiModal.title') }}</h3>
              <p class="muted">{{ t('studio.arranger.midiModal.meta', { bpm: pendingMidi.bpm, count: pendingMidi.parts.length }) }}</p>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.midiModal.close')" @click="pendingMidi = undefined">
              <IconSvg name="close" :size="13" />
            </button>
          </div>

          <div v-if="pendingMidi.warnings.length || pendingMidi.playbackLimits.length || pendingMidi.sharedChannels" class="midi-modal-notes">
            <p v-for="(warn, idx) in pendingMidi.warnings" :key="'w-' + idx">{{ warn }}</p>
            <p v-if="pendingMidi.playbackLimits.length">{{ t('studio.arranger.midiModal.playbackLimits', { limits: pendingMidi.playbackLimits.join(t('studio.arranger.midiModal.listSep')) }) }}</p>
            <p v-if="pendingMidi.sharedChannels">{{ t('studio.arranger.midiModal.sharedChannels') }}</p>
          </div>

          <div class="midi-modal-select-all">
            <button type="button" class="btn xs" @click="importIndexes = pendingMidi.parts.map((_, i) => i)">{{ t('studio.arranger.midiModal.selectAll') }}</button>
            <button type="button" class="btn xs" @click="importIndexes = []">{{ t('studio.arranger.midiModal.selectNone') }}</button>
            <span class="muted">{{ t('studio.arranger.midiModal.selectedCount', { selected: importIndexes.length, total: pendingMidi.parts.length }) }}</span>
          </div>

          <div class="midi-modal-list">
            <label v-for="(item, i) in pendingMidi.parts" :key="i" class="midi-track-option">
              <input v-model="importIndexes" type="checkbox" :value="i" />
              <span class="midi-track-title">{{ item.name }}</span>
              <span class="muted mono midi-track-meta">
                Ch {{ item.channel }} · {{ gmProgramNames[item.program] }} #{{ item.program + 1 }} · {{ t('studio.arranger.ui.noteCountShort', { count: item.notes.length }) }} ·
                {{ item.channel === 10 ? t('studio.arranger.midiModal.drumDefaultMuted') : instrumentOptions.find((opt) => opt.value === item.instrument)?.label }}
              </span>
            </label>
          </div>

          <div class="midi-modal-foot">
            <button type="button" class="btn sm" @click="pendingMidi = undefined">{{ t('studio.arranger.midiModal.cancel') }}</button>
            <button type="button" class="btn sm primary" :disabled="!importIndexes.length" @click="confirmMidi">
              {{ t('studio.arranger.midiModal.importBtn', { count: importIndexes.length }) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Teleported Dedicated Modal for SVP / VSQX Singing Project Import (strictly separate from MIDI) -->
    <Teleport to="body">
      <div
        v-if="pendingSinging"
        class="export-modal-mask"
        role="dialog"
        aria-modal="true"
        :aria-label="pendingSinging.summary.format === 'svp' ? t('studio.arranger.singingModal.svpAria') : t('studio.arranger.singingModal.vsqxAria')"
        @click.self="pendingSinging = undefined"
      >
        <div class="export-modal-card midi-modal-card">
          <div class="midi-modal-head">
            <div>
              <h3>{{ pendingSinging.summary.format === 'svp' ? t('studio.arranger.singingModal.svpTitle') : t('studio.arranger.singingModal.vsqxTitle') }}</h3>
              <p class="muted">
                {{ t('studio.arranger.singingModal.meta', { file: pendingSinging.summary.fileName, bpm: pendingSinging.summary.bpm, count: pendingSinging.summary.tracks.length }) }}
              </p>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.midiModal.close')" @click="pendingSinging = undefined">
              <IconSvg name="close" :size="13" />
            </button>
          </div>

          <div class="singing-lang-grid" role="group" :aria-label="t('studio.arranger.singingModal.langGridAria')">
            <label class="dict-field">
              <span>{{ t('studio.arranger.singingModal.lang1') }}</span>
              <CustomSelect
                :model-value="singingPrimaryLang"
                :options="primaryLangOptions"
                size="sm"
                :aria-label="t('studio.arranger.singingModal.lang1Aria')"
                @update:model-value="singingPrimaryLang = $event as LyricsLanguage; if (singingSecondaryLang === singingPrimaryLang) singingSecondaryLang = ''"
              />
            </label>
            <label class="dict-field">
              <span>{{ t('studio.arranger.singingModal.lang2') }}</span>
              <CustomSelect
                :model-value="singingSecondaryLang"
                :options="singingSecondaryLangOptions"
                size="sm"
                :aria-label="t('studio.arranger.singingModal.lang2Aria')"
                @update:model-value="singingSecondaryLang = $event as LyricsLanguage | ''"
              />
            </label>
          </div>

          <label class="dict-check">
            <input v-model="singingRenderBreath" type="checkbox" />
            <span>{{ t('studio.arranger.singingModal.breathOpt') }}</span>
          </label>

          <div class="midi-modal-select-all">
            <button
              type="button"
              class="btn xs"
              @click="singingImportIndexes = pendingSinging.summary.tracks.filter((tr) => tr.noteCount > 0).map((tr) => tr.index)"
            >{{ t('studio.arranger.singingModal.selectNonEmpty') }}</button>
            <button type="button" class="btn xs" @click="singingImportIndexes = []">{{ t('studio.arranger.midiModal.selectNone') }}</button>
            <span class="muted">{{ t('studio.arranger.midiModal.selectedCount', { selected: singingImportIndexes.length, total: pendingSinging.summary.tracks.length }) }}</span>
          </div>

          <div class="midi-modal-list">
            <label
              v-for="track in pendingSinging.summary.tracks"
              :key="track.index"
              class="midi-track-option"
            >
              <input
                v-model="singingImportIndexes"
                type="checkbox"
                :value="track.index"
                :disabled="track.noteCount === 0"
              />
              <span class="midi-track-title">
                {{ track.name }}
                <span class="metric-chip">{{ track.detectedLangLabel }}</span>
                <span v-if="track.hasBreath" class="metric-chip">{{ t('studio.arranger.singingModal.hasBreath') }}</span>
              </span>
              <span class="muted mono midi-track-meta">
                {{ t('studio.arranger.ui.notesCount', { count: track.noteCount }) }}<template v-if="track.sampleLyrics"> · {{ track.sampleLyrics }}</template>
              </span>
            </label>
          </div>

          <div class="midi-modal-foot">
            <button type="button" class="btn sm" @click="pendingSinging = undefined">{{ t('studio.arranger.midiModal.cancel') }}</button>
            <button
              type="button"
              class="btn sm primary"
              :disabled="!singingImportIndexes.length || singingImporting"
              @click="confirmSinging"
            >
              {{ singingImporting ? t('studio.arranger.singingModal.importing') : t('studio.arranger.singingModal.importBtn', { count: singingImportIndexes.length }) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Teleported SV-Style Batch Fill Lyrics Modal -->
    <Teleport to="body">
      <div
        v-if="batchFillOpen"
        class="export-modal-mask"
        role="dialog"
        aria-modal="true"
        :aria-label="t('studio.arranger.batchFill.aria')"
        @click.self="batchFillOpen = false"
      >
        <div class="export-modal-card batch-fill-card">
          <div class="midi-modal-head">
            <div>
              <h3>{{ t('studio.arranger.batchFill.title') }}</h3>
              <p class="muted">{{ t('studio.arranger.batchFill.desc') }}</p>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.midiModal.close')" @click="batchFillOpen = false">
              <IconSvg name="close" :size="13" />
            </button>
          </div>

          <div class="batch-fill-controls">
            <label class="dict-field">
              <span>{{ t('studio.arranger.batchFill.startNote') }}</span>
              <CustomSelect
                :model-value="String(batchFillStartIndex)"
                :options="batchFillStartOptions"
                size="sm"
                :aria-label="t('studio.arranger.batchFill.startNoteAria')"
                @update:model-value="batchFillStartIndex = Number($event) || 0"
              />
            </label>
            <label class="dict-field">
              <span>{{ t('studio.arranger.ui.lang1') }}</span>
              <CustomSelect
                :model-value="batchFillPrimaryLang"
                :options="primaryLangShortOptions"
                size="sm"
                :aria-label="t('studio.arranger.batchFill.lang1Aria')"
                @update:model-value="batchFillPrimaryLang = $event as LyricsLanguage; if (batchFillSecondaryLang === batchFillPrimaryLang) batchFillSecondaryLang = ''"
              />
            </label>
            <label class="dict-field">
              <span>{{ t('studio.arranger.ui.lang2') }}</span>
              <CustomSelect
                :model-value="batchFillSecondaryLang"
                :options="batchFillSecondaryLangOptions"
                size="sm"
                :aria-label="t('studio.arranger.batchFill.lang2Aria')"
                @update:model-value="batchFillSecondaryLang = $event as LyricsLanguage | ''"
              />
            </label>
          </div>

          <label class="dict-field">
            <span>{{ t('studio.arranger.batchFill.contentLabel') }}</span>
            <textarea
              v-model="batchFillText"
              class="inp batch-fill-textarea"
              rows="4"
              :placeholder="t('studio.arranger.batchFill.contentPlaceholder')"
            />
          </label>

          <div class="batch-preview-box">
            <div class="batch-preview-head">
              <span class="muted">
                {{ t('studio.arranger.batchFill.previewPrefix', { parsed: batchFillPreview.length }) }}
                {{ Math.min(batchFillPreview.length, Math.max(0, batchFillOrderedEvents.length - batchFillStartIndex)) }}
                {{ t('studio.arranger.batchFill.previewSuffix', { avail: Math.max(0, batchFillOrderedEvents.length - batchFillStartIndex) }) }}
              </span>
              <span v-if="batchFillBusy" class="muted">{{ t('studio.arranger.ui.parsing') }}</span>
            </div>
            <div v-if="batchFillPreview.length" class="batch-preview-scroll">
              <table class="mini-tbl">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{{ t('studio.arranger.batchFill.colNote') }}</th>
                    <th>{{ t('studio.arranger.batchFill.colWord') }}</th>
                    <th>{{ t('studio.arranger.batchFill.colIpa') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(slot, idx) in batchFillPreview.slice(0, 60)" :key="idx">
                    <td class="mono">{{ batchFillStartIndex + idx + 1 }}</td>
                    <td class="mono">
                      {{
                        batchFillOrderedEvents[batchFillStartIndex + idx]
                          ? jianpuKeyLabel(batchFillOrderedEvents[batchFillStartIndex + idx].midi, tonic, notation)
                          : t('studio.arranger.batchFill.exceedsNotes')
                      }}
                    </td>
                    <td>{{ slot.text }}</td>
                    <td class="ipa" translate="no">{{ slot.kind === 'continuation' ? t('studio.arranger.batchFill.continuation') : (slot.ipa || '—') }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="midi-modal-foot">
            <button type="button" class="btn sm" @click="batchFillOpen = false">{{ t('studio.arranger.midiModal.cancel') }}</button>
            <button
              type="button"
              class="btn sm primary"
              :disabled="!batchFillPreview.length || batchFillBusy"
              @click="confirmBatchFill"
            >
              {{ t('studio.arranger.batchFill.applyBtn', { count: Math.min(batchFillPreview.length, Math.max(0, batchFillOrderedEvents.length - batchFillStartIndex)) }) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Teleported Missing IPA Lookup & Homophone Fix Assistant Modal -->
    <Teleport to="body">
      <div
        v-if="missingModalOpen"
        class="export-modal-mask"
        role="dialog"
        aria-modal="true"
        :aria-label="t('studio.arranger.missingModal.title')"
        @click.self="missingModalOpen = false"
      >
        <div class="export-modal-card missing-ipa-modal-card">
          <div class="midi-modal-head">
            <div>
              <h3>{{ t('studio.arranger.missingModal.title') }}</h3>
              <p class="muted">
                {{ t('studio.arranger.missingModal.meta', { dict: dictionaryFullName, occ: activeMissingSummary.occurrences.length, chars: activeMissingSummary.groups.length }) }}
              </p>
            </div>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.arranger.missingModal.closeAria')" @click="missingModalOpen = false">
              <IconSvg name="close" :size="13" />
            </button>
          </div>

          <div class="missing-char-chips" role="list" :aria-label="t('studio.arranger.missingModal.listAria')">
            <button
              v-for="group in activeMissingSummary.groups"
              :key="group.char"
              type="button"
              class="btn xs missing-char-chip"
              :class="{ active: selectedMissingGroup?.char === group.char }"
              @click="selectMissingCharGroup(group.char)"
            >
              <span>{{ group.char }}</span>
              <span v-if="group.count > 1" class="mono muted">×{{ group.count }}</span>
            </button>
          </div>

          <div v-if="selectedMissingGroup && selectedMissingRow" class="missing-ipa-body">
            <div class="missing-target-head">
              <div class="missing-target-title">
                <strong class="missing-target-char">{{ selectedMissingGroup.char }}</strong>
                <span class="muted mono">{{ t('studio.arranger.missingModal.occStatus', { count: selectedMissingGroup.count, ord: selectedMissingGroup.occurrences.find((o) => o.rowId === selectedMissingRow?.id)?.ordinal ?? 1 }) }}</span>
              </div>
              <div class="missing-target-actions">
                <button
                  type="button"
                  class="btn xs"
                  :title="t('studio.arranger.missingModal.locateTitle')"
                  @click="locateRow(selectedMissingRow.id)"
                >{{ t('studio.arranger.missingModal.locate') }}</button>
                <button
                  type="button"
                  class="btn xs"
                  :title="t('studio.arranger.missingModal.toTableTitle')"
                  @click="jumpToTableForSelectedMissing"
                >{{ t('studio.arranger.missingModal.toTable') }}</button>
              </div>
            </div>

            <div v-if="selectedMissingGroup.occurrences.length > 1" class="missing-occ-strip">
              <button
                v-for="(occ, idx) in selectedMissingGroup.occurrences.slice(0, 12)"
                :key="occ.rowId"
                type="button"
                class="btn xs"
                :class="{ active: selectedMissingRow.id === occ.rowId }"
                @click="missingModalSelectedRowId = occ.rowId; locateRow(occ.rowId)"
              >{{ t('studio.arranger.missingModal.occChip', { ord: occ.ordinal, idx: idx + 1 }) }}</button>
            </div>

            <div class="missing-method-grid">
              <label class="dict-field">
                <span>{{ t('studio.arranger.missingModal.method1', { char: selectedMissingGroup.char }) }}</span>
                <div class="missing-input-row">
                  <input
                    v-model="missingHomophoneInput"
                    type="text"
                    class="inp missing-homophone-inp"
                    :aria-label="t('studio.arranger.missingModal.homophoneAria')"
                    :placeholder="t('studio.arranger.missingModal.homophonePlaceholder')"
                    @keydown.enter.prevent="void runHomophoneLookup(missingHomophoneInput)"
                  />
                  <button
                    type="button"
                    class="btn sm"
                    :disabled="!missingHomophoneInput.trim() || missingHomophoneLoading"
                    @click="void runHomophoneLookup(missingHomophoneInput)"
                  >{{ missingHomophoneLoading ? t('studio.arranger.missingModal.searching') : t('studio.arranger.missingModal.searchHomophone') }}</button>
                </div>
              </label>

              <div v-if="missingHomophoneResult" class="missing-homophone-feedback">
                <div v-if="missingHomophoneResult.ok" class="missing-candidate-chips">
                  <span class="muted">{{ t('studio.arranger.missingModal.candidates', { char: missingHomophoneResult.queryChar }) }}</span>
                  <button
                    v-for="cand in missingHomophoneResult.readings"
                    :key="cand"
                    type="button"
                    class="btn xs ipa"
                    :class="{ active: missingIpaInput.trim() === cand }"
                    translate="no"
                    @click="pickHomophoneReading(cand)"
                  >[{{ cand }}]</button>
                </div>
                <p v-else class="missing-homophone-miss">{{ missingHomophoneResult.message }}</p>
              </div>

              <label class="dict-field">
                <span>{{ t('studio.arranger.missingModal.method2') }}</span>
                <input
                  v-model="missingIpaInput"
                  type="text"
                  class="inp ipa"
                  translate="no"
                  :aria-label="t('studio.arranger.missingModal.ipaInputAria')"
                  :placeholder="t('studio.arranger.missingModal.ipaPlaceholder')"
                  @keydown.enter.prevent="confirmMissingIpaFix"
                />
              </label>

              <p class="missing-phones-preview muted">
                <template v-if="missingModalPhonesPreview.length">
                  {{ t('studio.arranger.missingModal.phonesPreview') }}<span class="ipa" translate="no">{{ missingModalPhonesPreview.join(' · ') }}</span>
                </template>
                <template v-else>{{ t('studio.arranger.missingModal.phonesHint') }}</template>
              </p>

              <div class="missing-options-row">
                <label class="dict-check">
                  <input v-model="missingApplyAllSameChar" type="checkbox" />
                  <span>{{ t('studio.arranger.missingModal.applyAllSame', { count: selectedMissingGroup.count }) }}</span>
                </label>
                <label class="dict-check">
                  <input v-model="missingSaveToLexicon" type="checkbox" />
                  <span>{{ t('studio.arranger.missingModal.saveToBook', { book: missingSaveTargetBookName }) }}</span>
                </label>
              </div>
            </div>
          </div>

          <div class="midi-modal-foot">
            <button type="button" class="btn sm" @click="missingModalOpen = false">{{ t('studio.arranger.missingModal.later') }}</button>
            <button
              type="button"
              class="btn sm primary"
              :disabled="!missingModalPhonesPreview.length || !selectedMissingRow || active.locked"
              @click="confirmMissingIpaFix"
            >{{ missingApplyAllSameChar && (selectedMissingGroup?.count ?? 0) > 1 ? t('studio.arranger.missingModal.confirmCount', { count: selectedMissingGroup?.count ?? 0 }) : t('studio.arranger.missingModal.confirm') }}</button>
          </div>
        </div>
      </div>
    </Teleport>

    <ArrangerSendProgressModal :progress="sendProgress" @cancel="cancelArrangerSend" />
  </section>
</template>

<style scoped>
.arranger-panel {
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  container-type: inline-size;
  container-name: arranger-top;
}

/* Top Command Bar */
.arranger-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.arranger-toolbar::-webkit-scrollbar {
  display: none;
}
.toolbar-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-width: 0;
  flex: none;
}
.toolbar-voice {
  flex: 0 1 auto;
}
.toolbar-score {
  flex: 0 1 auto;
}
.bpm-control-top {
  width: 56px;
  height: var(--control-height-sm);
  min-height: var(--control-height-sm);
  padding: 0 6px;
  font-size: var(--control-font-size-sm);
}
.toolbar-divider {
  width: 1px;
  height: 20px;
  background: var(--border);
  flex: none;
}
.inline-control {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  font-size: var(--control-font-size-sm);
  color: var(--muted);
  min-width: 0;
}
.inline-control > span {
  color: var(--muted);
}
.inst-select { width: 82px; flex: none; }
.arranger-toolbar :deep(.arranger-voice-render.voice-render-select) {
  width: 176px;
  min-width: 108px;
  flex: 0 1 176px;
}
.pose-source-select { width: 122px; min-width: 84px; flex: 0 1 122px; }
.speaker-ref-select { width: 108px; min-width: 74px; flex: 0 1 108px; }
.target-select { width: 104px; min-width: 72px; flex: 0 1 104px; }
.stage-send {
  display: inline-flex;
  flex-wrap: nowrap;
  gap: 6px;
  align-items: center;
  margin-left: auto;
  flex: none;
  min-width: 0;
}

@container arranger-top (max-width: 1560px) {
  .toolbar-score .ctrl-prefix {
    display: none;
  }
}

@container arranger-top (max-width: 1380px) {
  .arranger-toolbar {
    gap: 6px;
    padding: 6px 10px;
  }
  .toolbar-group,
  .stage-send {
    gap: 4px;
  }
  .target-control > .ctrl-prefix {
    display: none;
  }
  .inst-select { width: 72px; }
  .arranger-toolbar :deep(.arranger-voice-render.voice-render-select) { width: 150px; }
  .pose-source-select { width: 104px; }
  .speaker-ref-select { width: 88px; }
  .target-select { width: 88px; }
  .notation-select { width: 82px; }
  .tonic-control { width: 70px; }
  .bpm-control-top { width: 50px; }
  .meter-control { width: 52px; }
}

@container arranger-top (max-width: 1180px) {
  .arranger-toolbar .lbl-sec,
  .arranger-toolbar .guide-compact :deep(span) {
    display: none;
  }
  .arranger-toolbar .btn.sm {
    padding-inline: 7px;
  }
}

@container arranger-top (max-width: 1000px) {
  .arranger-toolbar .lbl-mid {
    display: none;
  }
  .inst-select { width: 64px; }
  .arranger-toolbar :deep(.arranger-voice-render.voice-render-select) { width: 128px; }
  .pose-source-select { width: 92px; }
  .speaker-ref-select { width: 78px; }
  .target-select { width: 76px; }
}

@container arranger-top (max-width: 820px) {
  .arranger-toolbar .lbl-pri,
  .arranger-toolbar .toolbar-divider {
    display: none;
  }
}

/* Main Workspace Grid */
.arranger-workspace {
  min-height: 0;
  min-width: 0;
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: minmax(0, var(--lyrics-panel-width, 384px)) 9px minmax(0, 1fr);
  padding: 8px;
}
.lyrics-panel,
.roll-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.lyrics-panel {
  gap: 6px;
  padding: var(--pad-shell);
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* Track Actions & Track List */
.tracks-tour-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: none;
  min-width: 0;
}
.track-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.track-actions .btn,
.track-actions .example-select,
.track-actions .example-select :deep(.vc-sel-btn) {
  width: 100%;
  justify-content: center;
  margin: 0;
}
.track-actions .example-select :deep(.vc-sel-btn) {
  flex-direction: row-reverse;
  gap: 5px;
}
.track-actions .example-select :deep(.vc-sel-txt) {
  flex: 0 1 auto;
  text-align: center;
}
.tracks-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: var(--border-w) solid var(--panel-border);
  padding-top: 8px;
  min-width: 0;
  flex: none;
}
.tracks-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tracks-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tracks-empty {
  margin: 0;
  padding: 10px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) dashed var(--border);
  color: var(--muted);
  font-size: var(--control-font-size-xs);
  line-height: 1.45;
  text-align: center;
}
.section-title {
  font-size: var(--control-font-size-sm);
  font-weight: 600;
  color: var(--text);
}
.check-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--control-font-size-sm);
  color: var(--text);
  cursor: pointer;
  white-space: nowrap;
}
.check-inline input[type="checkbox"] {
  margin: 0;
  accent-color: var(--accent);
}
.part-strip {
  display: grid;
  gap: 5px;
  align-content: start;
  max-height: clamp(84px, 18vh, 220px);
  overflow-y: auto;
  padding: 2px 3px 3px 2px;
}
.track-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 3px 5px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--border);
  background: var(--ctrl-bg, var(--panel));
  transition: border-color var(--dur-fast) var(--ease-out-expo), background var(--dur-fast) var(--ease-out-expo);
}
.track-row.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 11%, var(--panel));
}
.track-row.muted {
  opacity: 0.65;
}
.track-row.hidden-track .track-select-area {
  opacity: 0.52;
}
.track-select-area {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
  padding: 2px 3px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.track-rename-editor {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.track-name-input {
  flex: 1;
  height: var(--control-height-sm);
  width: 100%;
  min-width: 0;
  padding-inline: 8px;
}
.part-identity {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  min-width: 0;
  font-size: var(--control-font-size-sm);
  font-weight: 600;
}
.part-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.part-kind-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.part-facts {
  color: var(--muted);
  font-size: var(--fs-micro);
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  font-variant-numeric: tabular-nums;
}
.track-flags {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.track-flag {
  min-width: 21px;
  padding-inline: 3px;
  justify-content: center;
  font-weight: 700;
}
.track-gain-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 2px 2px 0;
}
.track-speaker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 2px 0;
}
.track-speaker-label {
  font-size: var(--fs-micro);
  color: var(--muted);
  white-space: nowrap;
}
.track-speaker-select {
  flex: 1;
  min-width: 0;
}
.ref-audio-player {
  width: 100%;
  flex: none;
}

/* Disclosure & Lyrics/Score Editors */
.btn.lyrics-disclosure {
  justify-content: flex-start;
  flex: none;
  gap: 6px;
}
.lyrics-disclosure small {
  margin-inline-start: auto;
  color: var(--muted);
  font-size: var(--fs-micro);
}
.lyrics-disclosure[aria-expanded="true"] .disclosure-chevron {
  transform: rotate(90deg);
}
.track-editors {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
}
.track-editors > :not(.table-scroll) {
  flex: none;
}
.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.editor-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.edit-label {
  font-size: var(--control-font-size-sm);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
}
.notation-badge {
  padding: 1px 6px;
  border-radius: var(--r-pill);
  font-size: var(--fs-micro);
  font-weight: 600;
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  color: var(--accent);
}
.credit-line {
  font-size: var(--fs-micro);
  margin-top: -4px;
}
.dict-trigger {
  max-width: 136px;
}
.dict-trigger > span:first-of-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dict-count-pill {
  padding: 0 4px;
  border-radius: var(--r-pill);
  font-size: var(--fs-micro);
  background: color-mix(in srgb, var(--accent) 18%, var(--panel));
  color: var(--accent);
}
.score-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: var(--fs-micro);
  margin-top: -4px;
}
.dirty-tag {
  padding: 1px 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--warning) 18%, var(--panel));
  color: var(--warning);
  font-weight: 600;
}
.missing-ipa-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--warning) 48%, var(--border));
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--warning) 11%, var(--panel));
  font-size: var(--fs-micro);
}
.missing-ipa-count {
  color: var(--warning);
}
.missing-ipa-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* Syllable Table: Independent Scrollable Viewport */
.table-scroll {
  flex: 1 1 0;
  min-height: 152px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  border: 1px solid var(--border);
  border-radius: var(--r-panel);
  background: var(--panel);
}
.lyric-table {
  table-layout: fixed;
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--control-font-size-sm);
}
.lyric-table th {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky);
  padding: 6px 5px;
  background: color-mix(in srgb, var(--sidebar) 94%, var(--panel));
  border-bottom: 1px solid var(--border);
  text-align: left;
  color: var(--muted);
  font-weight: 600;
}
.lyric-word-col { width: 22%; }
.lyric-ipa-col { width: var(--ipa-column-width, 70px); }
.lyric-lex-col { width: 34px; }
.ipa-column-handle { position: absolute; inset: 1px 0 1px auto; width: 9px; z-index: var(--z-base); }
.ipa-column-handle::after { height: 14px; }
.ipa-column-handle:hover::after, .ipa-column-handle.dragging::after { height: 20px; }
.lyric-table th.col-lex, .lyric-table td.col-lex { text-align: center; padding-inline: 2px; }
.lyric-table td { padding: 4px; border-bottom: 1px solid var(--border); }
.lyric-table tr.selected td { background: color-mix(in srgb, var(--accent) 13%, var(--panel)); }
.lyric-table tr.playing-row td { background: color-mix(in srgb, var(--accent) 25%, var(--panel)); }
.lyric-table tr.playing-row td:first-child { box-shadow: inset 3px 0 var(--accent); }
.lyric-table tr.playing-row input { border-color: color-mix(in srgb, var(--accent) 75%, var(--border)); }
.word {
  max-width: 100%;
  padding: 1px 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  font: inherit;
  font-weight: 600;
  color: inherit;
  border: 0;
  background: none;
  cursor: pointer;
  white-space: nowrap;
  vertical-align: middle;
}
.tone { margin-left: 2px; color: var(--muted); font-size: var(--fs-micro); }
.cell-input { width: 100%; min-width: 0; min-height: 26px; padding: 3px 5px; }
.cell-input.missing { border-color: color-mix(in srgb, var(--warning) 72%, var(--border)); }
.lex-save.saved {
  color: var(--teal);
  border-color: color-mix(in srgb, var(--teal) 55%, var(--border));
  background: color-mix(in srgb, var(--teal) 14%, var(--panel));
}
.lyrics-empty {
  padding: 10px 8px;
  margin: 0;
  font-size: var(--control-font-size-sm);
  color: var(--muted);
  line-height: 1.5;
}

/* Piano Roll Panel */
.roll-panel {
  position: relative;
  padding: 4px;
  gap: 4px;
  container-type: inline-size;
  container-name: arranger-roll-bar;
}
.roll-panel :deep(.piano-scroll) {
  flex: 1 1 0;
}
.roll-edit-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  flex: none;
  min-width: 0;
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.roll-edit-toolbar::-webkit-scrollbar {
  display: none;
}
.roll-tools-seg {
  flex: none;
}
.roll-divider {
  width: 1px;
  height: 18px;
  background: var(--border);
  flex: none;
}
.roll-extras-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-width: 0;
  flex: none;
}
.notation-select { width: 92px; min-width: 72px; flex: 0 1 92px; }
.tonic-control { width: 82px; flex: none; }
.meter-control { width: 60px; flex: none; }
.snap-select { width: 62px; flex: none; }
.ref-part-select { width: 108px; min-width: 74px; flex: 0 1 108px; }
.damping-slider-wrap {
  width: 136px;
  flex: none;
}
.roll-more-trigger {
  margin-left: auto;
  flex: none;
}

@container arranger-roll-bar (max-width: 1180px) {
  .roll-edit-toolbar {
    gap: 5px;
    padding: 4px;
  }
  .roll-extras-group {
    gap: 4px;
  }
  .roll-edit-toolbar .ctrl-prefix {
    display: none;
  }
  .ref-part-select { width: 88px; }
  .damping-slider-wrap { width: 112px; }
}

@container arranger-roll-bar (max-width: 520px) {
  .roll-more-lbl,
  .roll-divider {
    display: none;
  }
}

/* Compact Roll Overflow Popover */
.roll-more-popover {
  position: absolute;
  top: 38px;
  right: 6px;
  z-index: var(--z-popover);
  width: min(296px, calc(100% - 12px));
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  background: var(--popover-bg);
  backdrop-filter: var(--glass-backdrop);
  box-shadow: var(--popover-shadow);
  color: var(--text);
  display: grid;
  gap: 8px;
  padding: 9px 10px;
}
.roll-more-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
  font-size: var(--control-font-size-sm);
}
.roll-more-body {
  display: grid;
  gap: 8px;
}
.roll-more-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.roll-more-field {
  display: grid;
  gap: 4px;
  font-size: var(--fs-micro);
  color: var(--muted);
}
.roll-more-full,
.roll-more-slider {
  width: 100%;
}

/* Contextual Bars (Lyric Assist / Selection Actions / Starter) */
.context-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding: 5px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
  font-size: var(--control-font-size-sm);
  flex: none;
}
.range-bar {
  border-color: color-mix(in srgb, var(--teal) 38%, var(--border));
  background: color-mix(in srgb, var(--teal) 9%, var(--panel));
}
.context-label {
  white-space: nowrap;
  color: var(--text);
}
.context-hint {
  font-size: var(--fs-micro);
  margin-left: auto;
}
.range-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.range-right {
  margin-left: auto;
}
.starter-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px dashed color-mix(in srgb, var(--accent) 42%, var(--border));
  background: color-mix(in srgb, var(--sidebar) 70%, var(--panel));
  font-size: var(--control-font-size-sm);
  color: var(--muted);
  flex: none;
}

/* Note / Syllable Micro-Tuning Popover */
.voice-popup {
  position: absolute;
  z-index: var(--z-popover);
  width: min(326px, calc(100% - 16px));
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  color: var(--text);
  background: var(--popover-bg);
  backdrop-filter: var(--glass-backdrop);
  box-shadow: var(--popover-shadow);
}
.voice-popup::after {
  content: '';
  position: absolute;
  left: var(--voice-popup-arrow);
  top: -5px;
  width: 8px;
  height: 8px;
  transform: translateX(-50%) rotate(45deg);
  background: inherit;
  border: inherit;
  border-right: 0;
  border-bottom: 0;
  pointer-events: none;
}
.voice-popup.opens-above::after {
  top: auto;
  bottom: -5px;
  transform: translateX(-50%) rotate(225deg);
}
.voice-popup-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}
.voice-popup-word {
  display: flex;
  align-items: baseline;
  min-width: 0;
  gap: 7px;
}
.voice-popup-word b {
  font-size: 1.2rem;
  color: var(--accent);
}
.voice-popup-word span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-popup-body {
  padding: 8px 10px 10px;
  display: grid;
  gap: 6px;
}
.phonation-popup {
  width: min(338px, calc(100% - 16px));
}
.phonation-section-label {
  font-size: var(--fs-micro);
  font-weight: 600;
  color: var(--muted);
}
.phonation-mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.phonation-mode-grid .btn {
  justify-content: center;
}
.phonation-range-hint,
.phonation-range-warn {
  margin: 0;
  font-size: var(--fs-micro);
  line-height: 1.35;
}
.phonation-range-warn {
  color: var(--warning);
}
.phonation-larynx-seg {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.voice-popup-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}
.popup-del {
  margin-left: auto;
}
.voice-popup-phrase {
  margin-top: 2px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
.voice-popup-phrase summary {
  cursor: pointer;
  color: var(--muted);
  font-size: var(--control-font-size-sm);
}
.expression-fields {
  display: grid;
  gap: 6px;
  padding-top: 4px;
}
.voice-popup-articulation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Bottom Footer (Legends + Shortcuts + Compact Zoom Sliders) */
.roll-help {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 4px 8px 2px;
  border-top: 1px solid var(--border);
  font-size: var(--fs-micro);
  color: var(--muted);
  flex: none;
}
.roll-legends {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.f0-legend-toggle {
  gap: 5px;
}
.f0-legend-toggle.active.is-actual {
  color: var(--teal);
  border-color: color-mix(in srgb, var(--teal) 55%, var(--border));
  background: color-mix(in srgb, var(--teal) 12%, var(--panel));
}
.f0-legend-toggle.active.is-preview {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 55%, var(--border));
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
}
.legend-swatch {
  width: 12px;
  height: 2.5px;
  border-radius: 2px;
  background: currentColor;
}
.f0-legend-toggle:not(.active) {
  opacity: 0.58;
}
.pitch-ref-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--violet, var(--accent));
  font-weight: 600;
}
.ref-swatch {
  width: 12px;
  border-top: 2px dashed currentColor;
}
.roll-shortcuts {
  font-size: var(--fs-micro);
  flex: 1 1 200px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.track-lang-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.track-lang-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-micro);
}
.track-breath-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: var(--fs-micro);
  color: var(--muted);
  cursor: pointer;
  white-space: nowrap;
}
.track-breath-toggle input {
  margin: 0;
  accent-color: var(--accent);
}
.footer-zooms {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  flex-shrink: 0;
}
.zoom-slider-item {
  width: clamp(152px, 12vw, 188px);
}
</style>

<style>
/* Teleported Dictionary Popover & MIDI Import Modal (global scope for Teleport to body) */
.dict-popover {
  position: fixed;
  z-index: var(--z-popover);
  width: min(348px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  padding: 10px 12px;
  display: grid;
  gap: 8px;
  background: var(--popover-bg, var(--panel));
  border: var(--border-w) solid var(--panel-border, var(--border));
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow, var(--panel-shadow));
  backdrop-filter: var(--glass-backdrop);
  color: var(--text);
}
.dict-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--control-font-size-sm);
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
}
.dict-pop-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dict-pinned-sec {
  display: grid;
  gap: 5px;
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--border);
}
.dict-pinned-label {
  font-size: var(--fs-micro);
  color: var(--muted);
}
.dict-pinned-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.dict-field {
  display: grid;
  gap: 4px;
  font-size: var(--fs-micro);
  color: var(--muted);
}
.dict-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dict-select {
  width: 100%;
}
.dict-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--control-font-size-sm);
  color: var(--text);
  cursor: pointer;
}
.dict-check input {
  margin: 0;
  accent-color: var(--accent);
}

.equalize-popover {
  position: fixed;
  z-index: var(--z-popover);
  width: min(316px, calc(100vw - 24px));
  padding: 10px 12px;
  display: grid;
  gap: 8px;
  background: var(--popover-bg);
  border: var(--border-w) solid var(--panel-border);
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
  backdrop-filter: var(--glass-backdrop);
  color: var(--text);
}
.equalize-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--control-font-size-sm);
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
}
.equalize-scope-row,
.equalize-exclude-group {
  display: grid;
  gap: 5px;
}
.equalize-sec-label {
  font-size: var(--fs-micro);
  color: var(--muted);
}
.equalize-scope-note {
  font-size: var(--control-font-size-sm);
  color: var(--text);
  line-height: 1.35;
}
.equalize-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--control-font-size-sm);
  color: var(--text);
  cursor: pointer;
}
.equalize-check input {
  margin: 0;
  accent-color: var(--accent);
}
.equalize-hint {
  margin: 0;
  font-size: var(--fs-micro);
  color: var(--muted);
  line-height: 1.4;
}
.equalize-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 2px;
}
.checked-coda-popover {
  width: min(352px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  scrollbar-width: thin;
}
.checked-coda-presets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.checked-coda-summary {
  padding: 5px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
  font-size: var(--fs-micro);
  color: var(--text);
  line-height: 1.35;
}
.checked-coda-section,
.checked-coda-targets {
  display: grid;
  gap: 4px;
}
.checked-coda-select {
  width: 100%;
}
.checked-coda-subchecks {
  display: grid;
  gap: 4px;
  padding: 5px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--ctrl-bg) 60%, transparent);
}
.checked-coda-indent {
  padding-left: 2px;
}
.checked-coda-inline-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.cons-lead-popover {
  width: min(368px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  scrollbar-width: thin;
}
.cons-lead-presets {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}
.cons-lead-presets .btn {
  justify-content: center;
  width: 100%;
}

.midi-modal-card {
  width: min(580px, calc(100vw - 32px));
  padding: 18px 20px;
  overflow-y: auto;
  scrollbar-width: thin;
  display: grid;
  gap: 12px;
}
.midi-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.midi-modal-head h3 {
  margin: 0 0 2px;
  font-size: 1.05rem;
}
.midi-modal-head p {
  margin: 0;
  font-size: var(--control-font-size-sm);
}
.midi-modal-notes {
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, var(--border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  font-size: var(--control-font-size-sm);
  display: grid;
  gap: 4px;
}
.midi-modal-notes p {
  margin: 0;
}
.midi-modal-select-all {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--control-font-size-sm);
}
.midi-modal-list {
  max-height: 290px;
  overflow-y: auto;
  display: grid;
  gap: 6px;
  padding-right: 4px;
}
.midi-track-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 8px;
  row-gap: 2px;
  align-items: center;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--ctrl-bg, var(--panel));
  cursor: pointer;
}
.midi-track-option input {
  grid-row: 1 / 3;
  margin: 0;
  accent-color: var(--accent);
}
.midi-track-title {
  font-weight: 600;
  font-size: var(--control-font-size-sm);
}
.midi-track-meta {
  font-size: var(--fs-micro);
}
.midi-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.singing-lang-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.batch-fill-card {
  width: min(660px, calc(100vw - 32px));
  padding: 18px 20px;
  overflow-y: auto;
  scrollbar-width: thin;
  display: grid;
  gap: 12px;
}
.batch-fill-controls {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}
.batch-fill-textarea {
  width: 100%;
  min-height: 76px;
  resize: vertical;
  font-family: inherit;
  line-height: 1.5;
}
.batch-preview-box {
  display: grid;
  gap: 6px;
}
.batch-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--fs-micro);
}
.batch-preview-scroll {
  max-height: 210px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
}
.missing-ipa-modal-card {
  width: min(620px, calc(100vw - 32px));
  padding: 18px 20px;
  overflow-y: auto;
  scrollbar-width: thin;
  display: grid;
  gap: 12px;
}
.missing-char-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 92px;
  overflow-y: auto;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 40%, var(--panel));
}
.missing-char-chip {
  gap: 4px;
}
.missing-ipa-body {
  display: grid;
  gap: 10px;
}
.missing-target-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warning) 42%, var(--border));
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
}
.missing-target-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.missing-target-char {
  font-size: 1.25rem;
  color: var(--text);
}
.missing-target-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.missing-occ-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.missing-method-grid {
  display: grid;
  gap: 10px;
}
.missing-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
}
.missing-homophone-feedback {
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--sidebar) 36%, var(--panel));
  font-size: var(--control-font-size-sm);
}
.missing-candidate-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.missing-homophone-miss {
  margin: 0;
  color: var(--warning);
}
.missing-phones-preview {
  margin: 0;
  font-size: var(--fs-micro);
}
.missing-options-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}
</style>

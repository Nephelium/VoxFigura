import { ref } from 'vue';
import { SAMPLE_RATE_HZ, evalF0, hzToSt, isValidF0Hz, msToSamples, stToHz, type PhonationAnchor, type Syllable, type QtaTargetSpan, type VcProject } from '@vocalcut/core';
import { ARRANGED_NOTE_RULE, ARRANGED_PORTAMENTO_RULE } from '@/components/studio/arranger-score';
import { arrangementPitchOptions, isArrangerPin } from '@/components/studio/arranger-pitch';
import { phoneTraits } from '@/data/ipa-segments';
import {
  resolveCreakyRegisterSpec,
  resolveFalsettoRegisterSpec,
  voqsProfile,
  type CreakyRegisterSpec,
  type FalsettoRegisterSpec,
} from '@/data/voqs-library';

export type UnmarkedIpaPitchMode = 'flat' | 'natural';

const UNMARKED_PITCH_KEY = 'vocalcut.unmarked-ipa-pitch.v1';

function readUnmarkedPitchMode(): UnmarkedIpaPitchMode {
  try {
    return localStorage.getItem(UNMARKED_PITCH_KEY) === 'natural' ? 'natural' : 'flat';
  } catch {
    return 'flat';
  }
}

export const unmarkedIpaPitchMode = ref<UnmarkedIpaPitchMode>(readUnmarkedPitchMode());

export function setUnmarkedIpaPitchMode(mode: UnmarkedIpaPitchMode): void {
  unmarkedIpaPitchMode.value = mode;
  try {
    localStorage.setItem(UNMARKED_PITCH_KEY, mode);
  } catch {
    // Keep the preference in memory when storage is unavailable.
  }
}

export const PIANO_ROLL_RULE = 'piano-roll-absolute';
export const isPianoNote = (span: QtaTargetSpan) => span.candidates.user?.rule === PIANO_ROLL_RULE;
export const isArrangedNote = (span: QtaTargetSpan) => span.candidates.score?.rule === ARRANGED_NOTE_RULE
  || span.candidates.score?.rule === ARRANGED_PORTAMENTO_RULE;
export const isAbsolutePitchTarget = (span: QtaTargetSpan) => isPianoNote(span) || isArrangedNote(span);

export function resolveQtaTargetCandidate(span: QtaTargetSpan | null | undefined) {
  if (!span) return undefined;
  return span.candidates.user ?? span.candidates.transfer ?? span.candidates.score ?? span.candidates.default;
}

export function effectiveSpeechRegisterRatio(
  syllables: readonly Syllable[],
  speechRegisterRatio?: number,
): number {
  if (
    typeof speechRegisterRatio !== 'number' ||
    !Number.isFinite(speechRegisterRatio) ||
    speechRegisterRatio <= 0 ||
    Math.abs(speechRegisterRatio - 1) <= 1e-3
  ) {
    return 1;
  }
  const hasArranged = syllables.some((syl) => syl.targets?.some(isArrangedNote));
  return hasArranged ? 1 : speechRegisterRatio;
}

export function resolveQtaTargetScale(
  span: QtaTargetSpan | null | undefined,
  syllables: readonly Syllable[],
  speechRegisterRatio?: number,
): number {
  if (span && isAbsolutePitchTarget(span)) return 1;
  return effectiveSpeechRegisterRatio(syllables, speechRegisterRatio);
}

export function displayTargetHzFromSt(st: number, referenceHz: number, scale: number): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return stToHz(st, referenceHz) * safeScale;
}

export function storedTargetStFromDisplayHz(displayHz: number, referenceHz: number, scale: number): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Number(hzToSt(displayHz / safeScale, referenceHz).toFixed(2));
}

export function absolutePianoNotes(syllables: readonly Syllable[], referenceHz: number) {
  return syllables.flatMap((syllable) => syllable.targets.filter(isPianoNote).map((span) => ({
    startSmp: span.start_smp,
    endSmp: span.end_smp,
    hz: stToHz(span.candidates.user!.b_end_st, referenceHz),
  }))).sort((a, b) => a.startSmp - b.startSmp);
}

export function evaluateControlPitch(
  project: VcProject, syllables: Syllable[], totalSmp: number, referenceHz: number,
  includePins = true, includePianoNotes = true,
  anchors: readonly PhonationAnchor[] = project.phonation_anchor_order.map((id) => project.phonation_anchors[id]).filter(Boolean),
  options?: { unmarkedPitchMode?: UnmarkedIpaPitchMode; speechRegisterRatio?: number; synthMode?: 'neural' | 'physical' },
) {
  const spans: QtaTargetSpan[] = [];
  for (const syl of syllables) {
    const qtaTargets = syl.targets?.filter((target) => !isPianoNote(target)) ?? [];
    if (qtaTargets.length) {
      for (const t of qtaTargets) {
        spans.push({ ...t, voiced: t.voiced !== false });
      }
    } else {
      spans.push({
        id: `${syl.id}_auto`,
        span_id: syl.id,
        start_smp: syl.start_smp,
        end_smp: syl.end_smp,
        voiced: true,
        candidates: { default: { m_st_per_s: 0, b_end_st: 0, lambda_per_s: 36, source: 'default' } },
      });
    }
  }
  const arranged = spans.some(isArrangedNote);
  const portamento = spans.some((span) => span.candidates.score?.rule === ARRANGED_PORTAMENTO_RULE);
  const pins = includePins ? project.f0_pins ?? [] : [];
  const baseline = evalF0({
    spans,
    total_smp: totalSmp,
    step_smp: 480,
    f_ref_hz: referenceHz,
    pins: portamento ? pins.filter((pin) => !isArrangerPin(pin)) : pins,
    context: arranged ? 'singing' : 'speech',
    speech_onset_from_target: true,
    vibrato: arranged ? project.vibrato ?? syllables[0]?.overrides.vibrato : project.vibrato,
    vibratoRegions: arranged ? syllables.flatMap(syllable => {
      const config = syllable.overrides.vibrato;
      if (!config || config.depth_cents === undefined) return [];
      return [{ start_smp: syllable.segments[syllable.nucleus_index]?.start_smp ?? syllable.start_smp,
        end_smp: syllable.end_smp, config }];
    }) : undefined,
    ...(portamento ? arrangementPitchOptions(pins.filter(isArrangerPin)) : {}),
  });
  if (!baseline.ok) return baseline;
  const pitchMode = options?.unmarkedPitchMode ?? unmarkedIpaPitchMode.value;
  if (!arranged && pitchMode === 'natural') {
    applyNaturalUnmarkedIntonation(baseline.value, syllables, referenceHz, includePins ? project.f0_pins : undefined);
  }
  const registerRatio = options?.speechRegisterRatio;
  if (!arranged && typeof registerRatio === 'number' && Number.isFinite(registerRatio) && registerRatio > 0 && Math.abs(registerRatio - 1) > 1e-3) {
    for (let i = 0; i < baseline.value.f0_hz.length; i++) {
      const hz = baseline.value.f0_hz[i];
      if (hz > 0) {
        const shifted = hz * registerRatio;
        baseline.value.f0_hz[i] = shifted;
        baseline.value.f0_st[i] = hzToSt(shifted, referenceHz);
      }
    }
  }
  const flutterPct = project.perturbation?.flutter ?? 0;
  if (!arranged && flutterPct > 0) {
    applySpeechMicroFlutter(
      baseline.value,
      flutterPct,
      project.perturbation?.seed ?? 20261122,
      referenceHz,
      includePins ? project.f0_pins : undefined,
    );
  }
  if (!arranged) {
    applyVoqsRegister(
      baseline.value,
      anchors,
      syllables,
      totalSmp,
      referenceHz,
      includePins ? project.f0_pins : undefined,
      options?.synthMode ?? 'neural',
    );
  }
  if (!includePianoNotes) return baseline;
  const notes = absolutePianoNotes(syllables, referenceHz);
  if (!notes.length) return baseline;
  let cursor = 0;
  for (const [index, time] of baseline.value.times_smp.entries()) {
    while (notes[cursor] && notes[cursor].endSmp <= time) cursor++;
    const note = notes[cursor];
    if (note && note.startSmp <= time && isValidF0Hz(note.hz)) {
      baseline.value.f0_hz[index] = note.hz;
      baseline.value.f0_st[index] = hzToSt(note.hz, referenceHz);
    }
  }
  return baseline;
}

function isUnmarkedFlatSyllable(syllable: Syllable): boolean {
  if (syllable.tone_levels) return false;
  if (syllable.overrides?.f0_resid?.length) return false;
  const qtaTargets = syllable.targets?.filter((target) => !isPianoNote(target)) ?? [];
  if (!qtaTargets.length) return true;
  return qtaTargets.every((target) => {
    const c = target.candidates;
    if (c.user || c.transfer || c.score) return false;
    return Math.abs(c.default?.m_st_per_s ?? 0) < 1e-6;
  });
}

function applyNaturalUnmarkedIntonation(
  pitch: { times_smp: number[]; f0_hz: number[]; f0_st: number[] },
  syllables: readonly Syllable[],
  referenceHz: number,
  pins: VcProject['f0_pins'],
) {
  const unmarked = syllables
    .filter((syl) => syl.end_smp > syl.start_smp && isUnmarkedFlatSyllable(syl))
    .sort((a, b) => a.start_smp - b.start_smp);
  if (!unmarked.length) return;
  const pauseResetSmp = msToSamples(150);
  const phrases: Array<{ start_smp: number; end_smp: number }> = [];
  for (const syl of unmarked) {
    const last = phrases.at(-1);
    if (last && syl.start_smp - last.end_smp <= pauseResetSmp) {
      last.end_smp = Math.max(last.end_smp, syl.end_smp);
    } else {
      phrases.push({ start_smp: syl.start_smp, end_smp: syl.end_smp });
    }
  }
  const fadeSmp = msToSamples(25);
  let phraseIndex = 0;
  for (let i = 0; i < pitch.times_smp.length; i++) {
    const time = pitch.times_smp[i];
    while (phrases[phraseIndex] && phrases[phraseIndex].end_smp <= time) phraseIndex++;
    const phrase = phrases[phraseIndex];
    if (!phrase || time < phrase.start_smp) continue;
    let pinWeight = 1;
    if (pins?.length) {
      for (const pin of pins) {
        if (time >= pin.start_smp && time <= pin.end_smp) {
          pinWeight = 0;
          break;
        }
        const dist = time < pin.start_smp ? pin.start_smp - time : time - pin.end_smp;
        if (dist < fadeSmp) {
          const u = dist / fadeSmp;
          pinWeight = Math.min(pinWeight, 0.5 * (1 - Math.cos(Math.PI * u)));
        }
      }
    }
    if (pinWeight <= 0) continue;
    const span = Math.max(1, phrase.end_smp - phrase.start_smp);
    const u = Math.max(0, Math.min(1, (time - phrase.start_smp) / span));
    // Gentle citation-form arch + soft final declination (~1.1 st total excursion).
    const rawOffsetSt = (0.45 * Math.sin(Math.PI * Math.pow(u, 0.78)) - 0.85 * (0.5 - 0.5 * Math.cos(Math.PI * u))) * pinWeight;
    const curSt = pitch.f0_st[i];
    const nextSt = curSt + rawOffsetSt;
    pitch.f0_st[i] = nextSt;
    pitch.f0_hz[i] = stToHz(nextSt, referenceHz);
  }
}

function isAutomaticProsodyPin(pin: { id: string }): boolean {
  return pin.id === 'prosody' || pin.id.startsWith('prosody-') || /^s\d+_prosody(?:-|$)/.test(pin.id);
}

const CREAKY_DIACRITIC_SPEC = resolveCreakyRegisterSpec('V\u0330')!;
const VOQS_FULL_REGISTER_BLEND = 0.70;

function hasExplicitNonModalPhonation(anchor: PhonationAnchor | undefined): boolean {
  if (!anchor) return false;
  if (anchor.regime !== 'modal') return true;
  if (anchor.voqs?.symbol) {
    const prof = voqsProfile(anchor.voqs.symbol);
    if (prof && prof.symbol !== 'V' && prof.group !== 'height') return true;
  }
  return false;
}

function userPinTaperAt(time: number, userPins: VcProject['f0_pins'] | undefined, fadeSmp: number): number {
  if (!userPins?.length) return 1;
  let pinWeight = 1;
  for (const pin of userPins) {
    if (pin.start_smp <= time && time <= pin.end_smp) return 0;
    const dist = time < pin.start_smp ? pin.start_smp - time : time - pin.end_smp;
    if (dist < fadeSmp) {
      const u = dist / fadeSmp;
      pinWeight = Math.min(pinWeight, 0.5 * (1 - Math.cos(Math.PI * u)));
    }
  }
  return pinWeight;
}

function medianPositive(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function collectCreakyDiacriticRuns(syllables: readonly Syllable[]): Array<{ startSmp: number; endSmp: number }> {
  const raw: Array<{ startSmp: number; endSmp: number }> = [];
  for (const syl of syllables) {
    for (const seg of syl.segments) {
      if (seg.role === 'rest' || seg.voiced === false || seg.end_smp <= seg.start_smp) continue;
      if (phoneTraits(seg.ipa).creaky) {
        raw.push({ startSmp: seg.start_smp, endSmp: seg.end_smp });
      }
    }
  }
  if (!raw.length) return [];
  raw.sort((a, b) => a.startSmp - b.startSmp);
  const mergeGapSmp = msToSamples(5);
  const merged: Array<{ startSmp: number; endSmp: number }> = [{ ...raw[0] }];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    if (raw[i].startSmp <= prev.endSmp + mergeGapSmp) {
      prev.endSmp = Math.max(prev.endSmp, raw[i].endSmp);
    } else {
      merged.push({ ...raw[i] });
    }
  }
  return merged;
}

function applyVoqsRegister(
  pitch: { times_smp: number[]; f0_hz: number[]; f0_st: number[] },
  anchors: readonly PhonationAnchor[],
  syllables: readonly Syllable[],
  endSmp: number,
  referenceHz: number,
  pins: VcProject['f0_pins'],
  synthMode: 'neural' | 'physical' = 'neural',
) {
  const sorted = [...anchors].sort((a, b) => a.t_smp - b.t_smp);
  const creakyDiacRuns = collectCreakyDiacriticRuns(syllables);
  const hasFalsetto = sorted.some((a) => a.regime === 'falsetto');
  const hasCreakyVoqs = sorted.some((a) => {
    const spec = resolveCreakyRegisterSpec(a);
    return Boolean(spec?.lowersRegister);
  });
  if (!hasFalsetto && !hasCreakyVoqs && !creakyDiacRuns.length) return;

  const userPins = pins?.filter((pin) => !isAutomaticProsodyPin(pin));
  const fadeSmp = msToSamples(20);

  const isPhysical = synthMode === 'physical';

  // 1. Falsetto register lift (F, F̣, F̰, F̰̣): aligned 1:1 with VoiceMixer `_shift_f0_register_m33`
  //    (target median F0: F=400 Hz, F̣=360 Hz, F̰=340 Hz, F̰̣=310 Hz; adaptive min lift +8 / +7 / +6 / +5.5 st;
  //    default degree 2 blend=0.70 reaches full register lift while degree 1=0.35 gives a lighter 50% lift).
  if (hasFalsetto) {
    interface FalsettoFrameReq {
      key: string;
      spec: FalsettoRegisterSpec;
      mix: number;
      runStartSmp: number;
      runEndSmp: number;
    }
    const falReqs: Array<FalsettoFrameReq | null> = new Array(pitch.times_smp.length).fill(null);
    let fIdx = -1;
    for (let frame = 0; frame < pitch.times_smp.length; frame++) {
      const time = pitch.times_smp[frame];
      while (sorted[fIdx + 1]?.t_smp <= time) fIdx++;
      const anchor = sorted[fIdx];
      if (!anchor) continue;
      const spec = resolveFalsettoRegisterSpec(anchor);
      if (!spec) continue;
      const nextAnchor = sorted[fIdx + 1];
      const blend = Math.max(0, Math.min(1, Number.isFinite(anchor.blend) ? anchor.blend : 1));
      const mix = Math.min(1, blend / VOQS_FULL_REGISTER_BLEND);
      falReqs[frame] = {
        key: `falsetto:${spec.presetId}`,
        spec,
        mix,
        runStartSmp: anchor.t_smp,
        runEndSmp: nextAnchor?.t_smp ?? endSmp,
      };
    }

    let i = 0;
    while (i < falReqs.length) {
      const first = falReqs[i];
      if (!first) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < falReqs.length && falReqs[j]?.key === first.key) j++;

      const runStartSmp = first.runStartSmp;
      const runEndSmp = falReqs[j - 1]!.runEndSmp;
      const edges = new Float64Array(j - i);
      const activeF0: number[] = [];
      const highWeightF0: number[] = [];
      let maxEdge = 0;

      for (let k = i; k < j; k++) {
        const time = pitch.times_smp[k];
        const pinWeight = userPinTaperAt(time, userPins, fadeSmp);
        const fadeIn = runStartSmp <= 0 ? 1 : Math.min(1, Math.max(0, (time - runStartSmp) / fadeSmp));
        const fadeOut = runEndSmp >= endSmp ? 1 : Math.min(1, Math.max(0, (runEndSmp - time) / fadeSmp));
        const edge = Math.min(1, fadeIn, fadeOut) * pinWeight;
        edges[k - i] = edge;
        const hz = pitch.f0_hz[k];
        if (hz > 0 && edge > 0) {
          activeF0.push(hz);
          if (edge > maxEdge) maxEdge = edge;
        }
      }

      if (activeF0.length > 0 && maxEdge > 0) {
        for (let k = i; k < j; k++) {
          const hz = pitch.f0_hz[k];
          if (hz > 0 && edges[k - i] >= 0.5 * maxEdge) highWeightF0.push(hz);
        }
        const refHz = medianPositive(highWeightF0.length ? highWeightF0 : activeF0);
        const spec = first.spec;
        const ceilHz = isPhysical ? spec.physicalCeilHz : spec.ceilHz;
        const adaptiveHz = Math.min(ceilHz * 0.96, refHz * Math.pow(2, spec.minLiftSemitones / 12));
        const effectiveTargetHz = Math.min(ceilHz, Math.max(spec.f0TargetHz, adaptiveHz));

        if (refHz < effectiveTargetHz) {
          const registerShiftSt = 12 * Math.log2(effectiveTargetHz / refHz);
          let highExcSt = 0;
          for (let k = i; k < j; k++) {
            const hz = pitch.f0_hz[k];
            if (hz <= 0 || edges[k - i] <= 0) continue;
            const excSt = 12 * Math.log2(hz / refHz);
            if (excSt > highExcSt) highExcSt = excSt;
          }
          const headroomSt = 12 * Math.log2(Math.max(ceilHz, effectiveTargetHz) / effectiveTargetHz);
          const cScale = highExcSt > headroomSt && highExcSt > 1e-6 ? Math.max(0, headroomSt / highExcSt) : 1;

          for (let k = i; k < j; k++) {
            const req = falReqs[k]!;
            const edge = edges[k - i];
            const hz = pitch.f0_hz[k];
            if (hz <= 0 || edge <= 0 || req.mix <= 0) continue;
            const pitchSt = 12 * Math.log2(hz / refHz);
            const targetShiftSt = Math.max(0, registerShiftSt + (cScale - 1) * pitchSt);
            const appliedSt = targetShiftSt * req.mix * edge;
            const shifted = hz * Math.pow(2, appliedSt / 12);
            if (isValidF0Hz(shifted)) {
              pitch.f0_hz[k] = shifted;
              pitch.f0_st[k] = hzToSt(shifted, referenceHz);
            }
          }
        }
      }

      i = j;
    }
  }

  // 2. Creaky / Creak proportional semitone register shift (C, V̰, V̰̣, legacy creaky, and IPA diacritic ◌̰).
  // Mirrors VoiceMixer `_shift_f0_register_m33`: shifts span median in semitones toward calibrated target F0
  // while smoothly compressing wide tonal excursions in semitone space so contours fit cleanly inside creak range.
  if (!hasCreakyVoqs && !creakyDiacRuns.length) return;

  interface CreakyFrameReq {
    key: string;
    spec: CreakyRegisterSpec;
    mix: number;
    runStartSmp: number;
    runEndSmp: number;
  }
  const frameReqs: Array<CreakyFrameReq | null> = new Array(pitch.times_smp.length).fill(null);
  let anchorIdx = -1;
  let diacIdx = 0;
  for (let frame = 0; frame < pitch.times_smp.length; frame++) {
    const time = pitch.times_smp[frame];
    while (sorted[anchorIdx + 1]?.t_smp <= time) anchorIdx++;
    while (diacIdx < creakyDiacRuns.length && creakyDiacRuns[diacIdx].endSmp <= time) diacIdx++;

    const anchor = sorted[anchorIdx];
    const nextAnchor = sorted[anchorIdx + 1];
    if (hasExplicitNonModalPhonation(anchor)) {
      const spec = resolveCreakyRegisterSpec(anchor);
      if (spec?.lowersRegister) {
        const blend = Math.max(0, Math.min(1, Number.isFinite(anchor.blend) ? anchor.blend : 1));
        const mix = Math.min(1, blend / VOQS_FULL_REGISTER_BLEND);
        frameReqs[frame] = {
          key: `voqs:${spec.presetId}`,
          spec,
          mix,
          runStartSmp: anchor.t_smp,
          runEndSmp: nextAnchor?.t_smp ?? endSmp,
        };
      }
      continue;
    }

    const diacRun = creakyDiacRuns[diacIdx];
    if (diacRun && diacRun.startSmp <= time && time < diacRun.endSmp) {
      frameReqs[frame] = {
        key: 'diacritic:creaky',
        spec: CREAKY_DIACRITIC_SPEC,
        mix: 1,
        runStartSmp: diacRun.startSmp,
        runEndSmp: diacRun.endSmp,
      };
    }
  }

  let i = 0;
  while (i < frameReqs.length) {
    const first = frameReqs[i];
    if (!first) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < frameReqs.length && frameReqs[j]?.key === first.key) j++;

    const runStartSmp = first.runStartSmp;
    const runEndSmp = frameReqs[j - 1]!.runEndSmp;
    const edges = new Float64Array(j - i);
    const activeF0: number[] = [];
    const highWeightF0: number[] = [];
    let maxEdge = 0;

    for (let k = i; k < j; k++) {
      const time = pitch.times_smp[k];
      const pinWeight = userPinTaperAt(time, userPins, fadeSmp);
      const fadeIn = runStartSmp <= 0 ? 1 : Math.min(1, Math.max(0, (time - runStartSmp) / fadeSmp));
      const fadeOut = runEndSmp >= endSmp ? 1 : Math.min(1, Math.max(0, (runEndSmp - time) / fadeSmp));
      const edge = Math.min(1, fadeIn, fadeOut) * pinWeight;
      edges[k - i] = edge;
      const hz = pitch.f0_hz[k];
      if (hz > 0 && edge > 0) {
        activeF0.push(hz);
        if (edge > maxEdge) maxEdge = edge;
      }
    }

    if (activeF0.length > 0 && maxEdge > 0) {
      for (let k = i; k < j; k++) {
        const hz = pitch.f0_hz[k];
        if (hz > 0 && edges[k - i] >= 0.5 * maxEdge) highWeightF0.push(hz);
      }
      const refHz = medianPositive(highWeightF0.length ? highWeightF0 : activeF0);
      const spec = first.spec;
      const targetHz = isPhysical ? spec.physicalF0TargetHz : spec.f0TargetHz;
      const floorHz = isPhysical ? spec.physicalFloorHz : spec.floorHz;
      const ceilHz = isPhysical ? spec.physicalCeilHz : spec.ceilHz;

      if (refHz > targetHz) {
        const registerShiftSt = 12 * Math.log2(targetHz / refHz);
        let lowExcSt = 0;
        let highExcSt = 0;
        for (let k = i; k < j; k++) {
          const hz = pitch.f0_hz[k];
          if (hz <= 0 || edges[k - i] <= 0) continue;
          const excSt = 12 * Math.log2(hz / refHz);
          if (excSt < lowExcSt) lowExcSt = excSt;
          if (excSt > highExcSt) highExcSt = excSt;
        }
        const footroomSt = 12 * Math.log2(Math.min(floorHz, targetHz) / targetHz);
        const headroomSt = 12 * Math.log2(Math.max(ceilHz, targetHz) / targetHz);
        const cDown = lowExcSt < footroomSt && Math.abs(lowExcSt) > 1e-6 ? Math.max(0, footroomSt / lowExcSt) : 1;
        const cUp = highExcSt > headroomSt && highExcSt > 1e-6 ? Math.max(0, headroomSt / highExcSt) : 1;
        const cScale = Math.min(1, cDown, cUp);

        for (let k = i; k < j; k++) {
          const req = frameReqs[k]!;
          const edge = edges[k - i];
          const hz = pitch.f0_hz[k];
          if (hz <= 0 || edge <= 0 || req.mix <= 0) continue;
          const pitchSt = 12 * Math.log2(hz / refHz);
          const targetShiftSt = Math.min(0, registerShiftSt + (cScale - 1) * pitchSt);
          const appliedSt = targetShiftSt * req.mix * edge;
          const shifted = hz * Math.pow(2, appliedSt / 12);
          if (isValidF0Hz(shifted)) {
            pitch.f0_hz[k] = shifted;
            pitch.f0_st[k] = hzToSt(shifted, referenceHz);
          }
        }
      }
    }

    i = j;
  }
}

function applySpeechMicroFlutter(
  pitch: { times_smp: number[]; f0_hz: number[]; f0_st: number[] },
  flutterPct: number,
  seed: number,
  referenceHz: number,
  pins: VcProject['f0_pins'],
) {
  const depthSt = (Math.min(100, Math.max(0, flutterPct)) / 100) * 0.55;
  if (depthSt <= 1e-5) return;
  const userPins = pins?.filter((pin) => !isAutomaticProsodyPin(pin));
  const phaseA = ((seed % 997) / 997) * Math.PI * 2;
  const phaseB = (((seed * 31) % 991) / 991) * Math.PI * 2;
  const phaseC = (((seed * 73) % 983) / 983) * Math.PI * 2;
  for (let i = 0; i < pitch.times_smp.length; i++) {
    const hz = pitch.f0_hz[i];
    if (!(hz > 0)) continue;
    const tSmp = pitch.times_smp[i];
    if (userPins?.some((pin) => tSmp >= pin.start_smp && tSmp <= pin.end_smp)) continue;
    const tSec = tSmp / SAMPLE_RATE_HZ;
    // Klatt-style 3-sine quasi-random micro-flutter (12.7 / 7.1 / 4.7 Hz)
    const mod =
      0.52 * Math.sin(2 * Math.PI * 12.7 * tSec + phaseA) +
      0.31 * Math.sin(2 * Math.PI * 7.1 * tSec + phaseB) +
      0.17 * Math.sin(2 * Math.PI * 4.7 * tSec + phaseC);
    const nextSt = pitch.f0_st[i] + mod * depthSt;
    const nextHz = stToHz(nextSt, referenceHz);
    if (isValidF0Hz(nextHz)) {
      pitch.f0_st[i] = nextSt;
      pitch.f0_hz[i] = nextHz;
    }
  }
}

<script setup lang="ts">
import { computed } from 'vue';
import { VOQS_M33_SOURCE14_META, VOQS_PRESET_CURVES } from '@/data/voqs-preset-curves';
import {
  formatSemitoneShift,
  getDisabledMixerPresetNotice,
  parsePresetTitle,
  resolvePresetSource14Pa,
  type MixerPreset,
} from './voice-mixer';
import { formatM33Value, M33_SOURCE14_SPECS } from './voice-mixer-m33';
import { t } from '@/i18n';

export interface HoverAnchorRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const props = defineProps<{
  preset: MixerPreset | null;
  anchorRect: HoverAnchorRect | null;
  overrideSource14?: readonly number[] | null;
  isModified?: boolean;
}>();

const disabledNotice = computed(() => getDisabledMixerPresetNotice(props.preset));
const snapshot = computed(() =>
  props.preset?.builtin && !disabledNotice.value ? VOQS_PRESET_CURVES[props.preset.id] ?? null : null,
);
const recordingRef = computed(() => {
  if (!props.preset?.builtin || disabledNotice.value || !snapshot.value) return null;
  return { recordingId: snapshot.value.recordingId, recordingTitle: snapshot.value.recordingTitle };
});

const title = computed(() => parsePresetTitle(props.preset?.label ?? ''));
const activeSource14 = computed<number[] | undefined>(() => {
  if (props.overrideSource14 && props.overrideSource14.length === 14) {
    return [...props.overrideSource14];
  }
  return resolvePresetSource14Pa(props.preset);
});

const modalBaseline14 = computed<number[]>(() => {
  const modalSnap = VOQS_PRESET_CURVES.modal?.source14;
  if (modalSnap && modalSnap.length === 14) {
    return modalSnap.map((col, idx) => {
      const valid = col.filter((v): v is number => v !== null && Number.isFinite(v));
      if (!valid.length) return M33_SOURCE14_SPECS[idx].neutral;
      return valid[Math.floor(valid.length / 2)];
    });
  }
  return M33_SOURCE14_SPECS.map((s) => s.neutral);
});

const popoverStyle = computed(() => {
  const rect = props.anchorRect;
  if (!rect || typeof window === 'undefined') return {};
  const isDisabled = Boolean(disabledNotice.value);
  const cardW = isDisabled ? 344 : 496;
  const estH = isDisabled ? 168 : 446;
  const gap = 10;
  let left = rect.right + gap;
  if (left + cardW > window.innerWidth - 12) {
    left = Math.max(12, rect.left - cardW - gap);
  }
  const top = Math.max(12, Math.min(rect.top - 10, window.innerHeight - estH - 12));
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
  };
});

interface MiniCurve {
  key: string;
  name: string;
  unit: string;
  targetText: string;
  rangeText: string;
  path: string;
  targetY: number | null;
}

function fmtShort(v: number, idx: number): string {
  const spec = M33_SOURCE14_SPECS[idx];
  return spec ? formatM33Value(v, spec) : v.toFixed(2);
}

function buildSynthesizedMorphSeries(baseVal: number, targetVal: number, count = 48): number[] {
  const pts: number[] = [];
  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let w = 1;
    if (u < 0.25) {
      const s = u / 0.25;
      w = s * s * (3 - 2 * s);
    } else if (u > 0.75) {
      const s = (1 - u) / 0.25;
      w = s * s * (3 - 2 * s);
    }
    pts.push(baseVal + (targetVal - baseVal) * w);
  }
  return pts;
}

const isRealVoqsCurve = computed(() => Boolean(snapshot.value?.source14?.length === 14));

const source14Curves = computed<MiniCurve[]>(() => {
  const snap = snapshot.value;
  const src14 = activeSource14.value;
  const hasReal = Boolean(snap?.source14?.length === 14);
  if (!hasReal && (!src14 || src14.length !== 14)) return [];

  const modal = modalBaseline14.value;
  const seriesList: Array<Array<number | null>> = hasReal
    ? snap!.source14
    : VOQS_M33_SOURCE14_META.map((_, idx) => buildSynthesizedMorphSeries(modal[idx], src14![idx]));

  return VOQS_M33_SOURCE14_META.map((meta, idx) => {
    const pts = seriesList[idx] ?? [];
    const targetVal = src14 && src14.length === 14 ? src14[idx] : null;
    const valid = pts.filter((v): v is number => v !== null && Number.isFinite(v));
    if (targetVal !== null && Number.isFinite(targetVal)) valid.push(targetVal);
    if (!hasReal) {
      valid.push(meta.min, meta.max);
    }
    const min = valid.length ? Math.min(...valid) : meta.min;
    const max = valid.length ? Math.max(...valid) : meta.max;
    const span = Math.max(1e-6, max - min);
    const padMin = min - span * 0.1;
    const padSpan = Math.max(1e-6, max + span * 0.1 - padMin);

    let penUp = true;
    const dParts: string[] = [];
    const denom = Math.max(1, pts.length - 1);
    for (let i = 0; i < pts.length; i++) {
      const v = pts[i];
      if (v === null || !Number.isFinite(v)) {
        penUp = true;
        continue;
      }
      const x = (i / denom) * 100;
      const y = 24 - ((v - padMin) / padSpan) * 20;
      dParts.push(`${penUp ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
      penUp = false;
    }

    const rawMin = pts.reduce<number | null>(
      (acc, v) => (v !== null && Number.isFinite(v) ? (acc === null ? v : Math.min(acc, v)) : acc),
      null,
    );
    const rawMax = pts.reduce<number | null>(
      (acc, v) => (v !== null && Number.isFinite(v) ? (acc === null ? v : Math.max(acc, v)) : acc),
      null,
    );
    const targetY =
      targetVal !== null && Number.isFinite(targetVal) ? 24 - ((targetVal - padMin) / padSpan) * 20 : null;

    return {
      key: meta.key,
      name: M33_SOURCE14_SPECS[idx]?.label_zh ?? meta.name,
      unit: meta.unit,
      targetText: targetVal !== null ? `${fmtShort(targetVal, idx)}${meta.unit ? ` ${meta.unit}` : ''}` : '—',
      rangeText: !hasReal
        ? t('research.mixer.hc.modalVal', { val: fmtShort(modal[idx], idx) })
        : rawMin !== null && rawMax !== null
          ? `${fmtShort(rawMin, idx)}–${fmtShort(rawMax, idx)}`
          : '',
      path: dParts.join(' '),
      targetY,
    };
  });
});
</script>

<template>
  <Teleport to="body">
    <aside
      v-if="preset && anchorRect"
      class="mx-hover-card panel"
      :class="{ 'is-disabled': !!disabledNotice }"
      :style="popoverStyle"
      role="tooltip"
    >
      <header class="mx-hc-head">
        <div class="mx-hc-title">
          <strong>{{ title.zh }}</strong>
          <span v-if="title.en" class="muted">{{ title.en }}</span>
          <span v-if="isModified" class="mx-hc-pill modified">{{ t('research.mixer.hc.modified') }}</span>
        </div>
        <div class="mx-hc-tags">
          <span v-if="disabledNotice" class="mx-hc-pill disabled-badge">
            {{ t('research.mixer.hc.betaTag', { badge: disabledNotice.badge }) }}
          </span>
          <template v-else>
            <span v-if="!preset.builtin" class="mx-hc-pill">{{ t('research.mixer.hc.customPreset') }}</span>
            <span
              v-if="preset.f0_target_hz || Math.abs(preset.f0_shift_semitones) > 1e-4 || preset.default_f0_coupling"
              class="mx-hc-pill mono"
              :class="{ 'auto-f0': preset.default_f0_coupling }"
            >
              {{
                preset.f0_target_hz
                  ? preset.default_f0_coupling
                    ? t('research.mixer.hc.autoHz', { hz: preset.f0_target_hz })
                    : t('research.mixer.hc.targetHz', { hz: preset.f0_target_hz })
                  : preset.default_f0_coupling
                    ? t('research.mixer.hc.shiftAuto', { shift: formatSemitoneShift(preset.f0_shift_semitones) })
                    : formatSemitoneShift(preset.f0_shift_semitones)
              }}
            </span>
            <span v-if="preset.is_voiceless_target" class="mx-hc-pill">{{ t('research.mixer.hc.hasVoiceless') }}</span>
            <span v-if="recordingRef" class="mx-hc-ref mono">{{ recordingRef.recordingId }}</span>
          </template>
        </div>
      </header>

      <div v-if="disabledNotice" class="mx-hc-disabled-box">
        <p class="mx-hc-disabled-title">{{ disabledNotice.title }}</p>
        <p class="mx-hc-disabled-msg">{{ disabledNotice.message }}</p>
        <p class="mx-hc-disabled-tip">{{ disabledNotice.suggestion }}</p>
      </div>

      <template v-else>
        <p class="mx-hc-desc">{{ preset.desc }}</p>

        <div v-if="source14Curves.length" class="mx-hc-curves-wrap">
          <div class="mx-hc-sec-head">
            <span>
              {{
                isRealVoqsCurve
                  ? t('research.mixer.hc.realCurveTitle', { title: recordingRef?.recordingTitle ?? '' })
                  : t('research.mixer.hc.synthCurveTitle')
              }}
            </span>
            <span class="muted mono">{{ isRealVoqsCurve ? t('research.mixer.hc.realLegend') : t('research.mixer.hc.synthLegend') }}</span>
          </div>
          <div class="mx-hc-curve-grid">
            <div v-for="(curve, idx) in source14Curves" :key="curve.key" class="mx-hc-curve-item">
              <div class="mx-hc-curve-top">
                <strong :title="`${curve.name} (${curve.key})`">{{ curve.name }}</strong>
                <span class="mono">{{ curve.targetText }}</span>
              </div>
              <svg viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
                <rect class="hc-steady" x="30" y="1" width="40" height="24" />
                <line v-if="curve.targetY !== null" class="hc-target" x1="0" :y1="curve.targetY" x2="100" :y2="curve.targetY" />
                <path class="hc-line" :class="{ alt: idx % 2 === 1 }" :d="curve.path" />
              </svg>
              <div class="mx-hc-curve-bot">
                <span class="mono">{{ curve.key }}</span>
                <span class="mono">{{ curve.rangeText }}</span>
              </div>
            </div>
          </div>
        </div>
      </template>
    </aside>
  </Teleport>
</template>

<style scoped>
.mx-hover-card {
  position: fixed;
  z-index: var(--z-popover);
  width: 496px;
  max-width: calc(100vw - 24px);
  padding: 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  pointer-events: none;
  background: var(--popover-bg);
  border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--panel-border));
  box-shadow: var(--popover-shadow);
  backdrop-filter: blur(12px);
}

.mx-hover-card.is-disabled {
  width: 344px;
  border-color: color-mix(in srgb, var(--warning) 48%, var(--panel-border));
}

.mx-hc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mx-hc-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.mx-hc-title strong {
  font-size: 0.92rem;
  color: var(--text);
  white-space: nowrap;
}

.mx-hc-title span {
  font-size: 0.76rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mx-hc-tags {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.mx-hc-pill {
  padding: 1px 6px;
  border-radius: var(--r-pill);
  font-size: 0.71rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  color: var(--accent);
}

.mx-hc-pill.auto-f0 {
  background: color-mix(in srgb, var(--success) 18%, transparent);
  color: var(--success);
}

.mx-hc-pill.modified {
  background: color-mix(in srgb, var(--warning) 20%, transparent);
  color: var(--warning);
}

.mx-hc-ref {
  padding: 1px 5px;
  border-radius: var(--r-pill);
  font-size: 0.69rem;
  background: color-mix(in srgb, var(--teal) 14%, transparent);
  color: var(--teal);
}

.mx-hc-pill.disabled-badge {
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
}

.mx-hc-disabled-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 9px;
  border-radius: var(--r-ctrl);
  border: 1px dashed color-mix(in srgb, var(--warning) 42%, var(--panel-border));
  background: color-mix(in srgb, var(--app) 56%, var(--panel));
}

.mx-hc-disabled-title {
  margin: 0;
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--text);
}

.mx-hc-disabled-msg {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.48;
  color: var(--text);
  opacity: 0.9;
}

.mx-hc-disabled-tip {
  margin: 2px 0 0;
  font-size: 0.73rem;
  line-height: 1.4;
  color: var(--muted);
}

.mx-hc-desc {
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.38;
  color: var(--muted);
}

.mx-hc-curves-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, var(--panel-border) 68%, transparent);
}

.mx-hc-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.73rem;
  font-weight: 600;
  color: var(--text);
}

.mx-hc-sec-head .muted {
  font-size: 0.67rem;
  font-weight: 400;
}

.mx-hc-curve-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.mx-hc-curve-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 5px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 46%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--panel-border) 72%, transparent);
  min-width: 0;
}

.mx-hc-curve-top,
.mx-hc-curve-bot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  font-size: 0.67rem;
  white-space: nowrap;
}

.mx-hc-curve-top strong {
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
}

.mx-hc-curve-top span {
  color: var(--accent);
  font-weight: 600;
  flex: none;
}

.mx-hc-curve-bot {
  font-size: 0.62rem;
  color: var(--muted);
}

.mx-hc-curve-bot span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
}

.mx-hc-curve-item svg {
  display: block;
  width: 100%;
  height: 24px;
}

.hc-steady {
  fill: color-mix(in srgb, var(--accent) 12%, transparent);
}

.hc-target {
  stroke: var(--warning);
  stroke-width: 1px;
  stroke-dasharray: 2.5 2;
  stroke-opacity: 0.85;
  vector-effect: non-scaling-stroke;
}

.hc-line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.3px;
  vector-effect: non-scaling-stroke;
}

.hc-line.alt {
  stroke: var(--teal);
}
</style>

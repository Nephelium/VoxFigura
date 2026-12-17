<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { useWorkbenchStore } from '@/stores/workbench';
import { synthesisGainMode } from '@/data/voice-renderer';
import { VOQS_GROUPS, voqsProfile } from '@/data/voqs-library';
import { M27CurveEditor, type MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import { withImportedTractFrames } from '@/components/research/annotation-edit';
import { parseWavDataDurationSmp } from '@/data/workspace-transfer';
import { publicAssetUrl } from '@/utils/asset-url';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import { outputPoses, transferAnchors, transferOutputClip, transferRange, voiceTransferOperand, type TransferChoice, type VoiceTransferResult } from './voice-transfer';
import { useI18n } from '@/i18n';

const props = defineProps<{
  choices: TransferChoice[];
  save: (value: VoiceTransferResult) => Promise<void>;
  replaceClip: (value: VoiceTransferResult, target: TransferChoice) => Promise<void>;
}>();
const panel = ref<HTMLDetailsElement>();
const store = useWorkbenchStore();
const { t, locale: currentLocale } = useI18n();
const GROUP_IDS = ['speaker', 'tract_all', 'glottis', 'f0_pr'] as const;
type Group = typeof GROUP_IDS[number];
const groups = computed(() => [
  { id: 'speaker' as const, label: t('studio.vt.group.speaker') },
  { id: 'tract_all' as const, label: t('studio.vt.group.tractAll') },
  { id: 'glottis' as const, label: t('studio.vt.group.glottis') },
  { id: 'f0_pr' as const, label: t('studio.vt.group.f0Pr') },
]);
const SOURCE_KIND_OPTIONS = computed<ReadonlyArray<SelectOption<'clip' | 'voqs'>>>(() => [
  { value: 'clip', label: t('studio.vt.sourceKind.clip') },
  { value: 'voqs', label: t('studio.vt.sourceKind.voqs') },
]);
const VOQS_SYMBOL_OPTIONS = computed<ReadonlyArray<SelectOption<string>>>(() => {
  void currentLocale.value;
  return VOQS_GROUPS.flatMap(group =>
    group.profiles.map(profile => ({
      value: profile.symbol,
      label: `${profile.symbol} · ${profile.label}`,
      group: group.label,
      disabled: group.id === 'height',
    })),
  );
});

const reusable = (): MorphKnot[] => [{ t: 0, v: 0 }, { t: 1, v: 1 }];
const curves = ref<Record<Group, MorphKnot[]>>({ speaker: reusable(), tract_all: reusable(), glottis: reusable(), f0_pr: reusable() });
const enabled = ref<Group[]>(['tract_all']);
const drawing = ref<Group>('tract_all');
const targetId = ref('');
const sourceId = ref('');
const sourceKind = ref<'clip' | 'voqs'>('clip');
const voqsSymbol = ref('V̤');
const voqsTakeId = ref('');
const voqs = computed(() => voqsProfile(voqsSymbol.value));
const voqsTake = computed(() => voqs.value?.takes.find(take => take.id === voqsTakeId.value) ?? voqs.value?.takes[0]);
const targetFrom = ref(0);
const targetTo = ref(0);
const sourceFrom = ref(0);
const sourceTo = ref(0);
const target = computed(() => props.choices.find(choice => choice.id === targetId.value));
const source = computed(() => props.choices.find(choice => choice.id === sourceId.value));
const rhythm = ref(false);
const voicingGate = ref(true);
const canvas = ref<HTMLCanvasElement>();
const status = ref('');
const statusKind = ref<'info' | 'error'>('info');
const busy = ref(false);
const saving = ref(false);
const saved = ref(false);
const replaced = ref(false);
const preview = ref<VoiceTransferResult>();
const replacementTarget = ref<TransferChoice>();
const previewUrl = ref('');
let editor: M27CurveEditor | undefined;
let renderVersion = 0;
let cancel: AbortController | undefined;

const duration = (choice: TransferChoice | undefined) => (choice?.durationSmp ?? 0) / SAMPLE_RATE_HZ;
const usable = computed(() => Boolean(target.value && (sourceKind.value === 'voqs' ? voqsTake.value : source.value &&
  (targetId.value !== sourceId.value || targetFrom.value !== sourceFrom.value || targetTo.value !== sourceTo.value))));
const canBlendSpeaker = computed(() => Boolean(target.value?.audio && source.value?.audio));
const visibleGroups = computed(() => sourceKind.value === 'voqs' ? groups.value.filter(group => group.id === 'glottis' || group.id === 'f0_pr') : groups.value);
const resultSeconds = computed(() => Math.max(0, rhythm.value ? sourceTo.value - sourceFrom.value : targetTo.value - targetFrom.value));
const allowRender = computed(() => usable.value && (rhythm.value || enabled.value.length > 0));
const title = (choice: TransferChoice) => t('studio.vt.choiceSummary', {
  label: choice.label,
  sec: duration(choice).toFixed(2),
  kind: choice.audio ? t('studio.vt.choiceAudio') : t('studio.vt.choiceTract'),
});

const targetOptions = computed<SelectOption<string>[]>(() => [
  { value: '', label: t('studio.vt.pickTarget') },
  ...props.choices.map(choice => ({ value: choice.id, label: title(choice) })),
]);
const sourceOptions = computed<SelectOption<string>[]>(() => [
  { value: '', label: t('studio.vt.pickSource') },
  ...props.choices.map(choice => ({ value: choice.id, label: title(choice) })),
]);
const voqsTakeOptions = computed<SelectOption<string>[]>(() =>
  (voqs.value?.takes ?? []).map(take => ({ value: take.id, label: take.id })),
);
const drawingOptions = computed<SelectOption<Group>[]>(() =>
  visibleGroups.value.map(group => ({
    value: group.id,
    label: group.label,
    disabled: group.id === 'speaker' && !canBlendSpeaker.value,
  })),
);

defineExpose({
  openFor(id: string) {
    if (!panel.value || !props.choices.some(choice => choice.id === id)) return;
    targetId.value = id;
    if (!sourceId.value || sourceId.value === id) sourceId.value = props.choices.find(choice => choice.id !== id)?.id ?? '';
    panel.value.open = true;
    panel.value.scrollIntoView({ block: 'nearest' });
  },
});
watch(() => props.choices, list => {
  if (!list.some(choice => choice.id === targetId.value)) targetId.value = list[0]?.id ?? '';
  if (!list.some(choice => choice.id === sourceId.value)) sourceId.value = list.find(choice => choice.id !== targetId.value)?.id ?? '';
}, { immediate: true });
watch(targetId, () => { targetFrom.value = 0; targetTo.value = Math.min(15, duration(target.value)); }, { immediate: true });
watch(sourceId, () => { sourceFrom.value = 0; sourceTo.value = Math.min(15, duration(source.value)); }, { immediate: true });
watch(() => target.value?.durationSmp, () => {
  const maxDur = duration(target.value);
  if (targetFrom.value < 0 || targetFrom.value > maxDur) targetFrom.value = 0;
  if (targetTo.value > maxDur || targetTo.value <= targetFrom.value) targetTo.value = Math.min(15, maxDur);
});
watch(() => source.value?.durationSmp, () => {
  const maxDur = duration(source.value);
  if (sourceFrom.value < 0 || sourceFrom.value > maxDur) sourceFrom.value = 0;
  if (sourceTo.value > maxDur || sourceTo.value <= sourceFrom.value) sourceTo.value = Math.min(15, maxDur);
});
watch(drawing, group => {
  if (group === 'speaker' && !canBlendSpeaker.value) return;
  if (!enabled.value.includes(group)) enabled.value = [...enabled.value, group];
});
watch(canBlendSpeaker, available => {
  if (!available) {
    enabled.value = enabled.value.filter(group => group !== 'speaker');
    if (drawing.value === 'speaker') drawing.value = 'tract_all';
  }
});
watch(sourceKind, kind => {
  if (kind === 'voqs') {
    enabled.value = ['glottis'];
    drawing.value = 'glottis';
    rhythm.value = false;
  } else {
    enabled.value = ['tract_all'];
    drawing.value = 'tract_all';
  }
});

const alignedBoundaries = computed(() => {
  if (!usable.value || sourceKind.value === 'voqs') return [];
  try {
    return transferAnchors(transferRange(target.value!, targetFrom.value, targetTo.value), transferRange(source.value!, sourceFrom.value, sourceTo.value));
  } catch { return []; }
});

function clearPreview() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
  preview.value = undefined;
  replacementTarget.value = undefined;
  saved.value = false;
  replaced.value = false;
}

const activeCurveSnapshot = computed(() => JSON.stringify(enabled.value.map(g => [g, curves.value[g]])));
watch([targetId, sourceId, sourceKind, voqsSymbol, voqsTakeId, targetFrom, targetTo, sourceFrom, sourceTo, rhythm, voicingGate, activeCurveSnapshot], () => {
  renderVersion++;
  cancel?.abort();
  busy.value = false;
  status.value = '';
  statusKind.value = 'info';
  clearPreview();
});

function cancelRender() {
  renderVersion++;
  cancel?.abort();
  busy.value = false;
  statusKind.value = 'info';
  status.value = t('studio.vt.cancelled');
}

function updateEditor() {
  editor?.setKnots(curves.value[drawing.value], true);
  const clock = rhythm.value ? source.value : target.value;
  const fromSec = Math.max(0, rhythm.value ? sourceFrom.value : targetFrom.value);
  const offset = Math.max(0, (clock?.startSmp ?? 0) + Math.round(fromSec * SAMPLE_RATE_HZ));
  const samples = clock?.audio?.getChannelData(0);
  const step = Math.ceil(resultSeconds.value * SAMPLE_RATE_HZ / 96);
  const waveformPeaks = samples && step > 0 ? Array.from({ length: 96 }, (_, i) => {
    const start = Math.max(0, offset + i * step);
    let peak = 0;
    for (let s = start; s < Math.min(samples.length, start + step); s += 4) peak = Math.max(peak, Math.abs(samples[s] ?? 0));
    return peak;
  }) : [];
  editor?.setVisualContext({ durSec: resultSeconds.value, smoothMs: 25, enableGate: voicingGate.value, waveformPeaks });
}

watch(canvas, element => {
  editor?.destroy();
  editor = element ? new M27CurveEditor(element, { onChange: knots => { curves.value[drawing.value] = knots; } }) : undefined;
  updateEditor();
}, { flush: 'post' });
watch([drawing, resultSeconds, voicingGate, targetFrom, sourceFrom, targetId, sourceId, rhythm, store.resolvedColorMode, store.paletteId, store.customAccentHex], updateEditor);

function resetDrawing(value: number | null) {
  curves.value[drawing.value] = value === null ? reusable() : [{ t: 0, v: value }, { t: 1, v: value }];
  updateEditor();
}

async function render() {
  if (!allowRender.value || busy.value) return;
  clearPreview();
  busy.value = true;
  status.value = '';
  const version = ++renderVersion;
  cancel = new AbortController();
  try {
    const targetRange = transferRange(target.value!, targetFrom.value, targetTo.value);
    const sourceRange = sourceKind.value === 'clip' ? transferRange(source.value!, sourceFrom.value, sourceTo.value) : null;
    const project = store.project.value;
    const [operandA, operandB] = await Promise.all([voiceTransferOperand(targetRange, project), sourceRange ? voiceTransferOperand(sourceRange, project) : null]);
    if (version !== renderVersion) return;
    if (__APP_STATIC_WEB__) {
      throw new Error(t('studio.vt.staticWebLimit'));
    }
    const response = await fetch(publicAssetUrl('/api/models/voice-transfer'), {
      method: 'POST',
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(180000)]),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: operandA, source: operandB, anchors: sourceRange ? transferAnchors(targetRange, sourceRange) : [],
        voqs_source_id: sourceRange ? undefined : voqsTake.value?.id, audio_gain: synthesisGainMode.value,
        curves: Object.fromEntries(enabled.value.map(group => [group, curves.value[group]])), rhythm: rhythm.value, voicing_gate: voicingGate.value }),
    });
    const data = await response.json().catch(() => null);
    if (version !== renderVersion) return;
    if (!response.ok || !data?.ok) throw new Error(data?.hint || data?.error?.hint || t('studio.vt.errHttp', { status: response.status }));
    const bytes = Uint8Array.from(atob(data.audio_base64), character => character.charCodeAt(0));
    const title = t('studio.vt.resultTitle', { base: targetRange.choice.label.replace(/\.[^./\\]+$/, '') });
    const file = new File([bytes], title + '.wav', { type: 'audio/wav' });
    const durationSmp = parseWavDataDurationSmp(bytes, data.rate_hz) || Math.round((data.rows_pa?.length ?? 0) / 50 * SAMPLE_RATE_HZ);
    const frames = outputPoses(data.rows_pa);
    const clip = transferOutputClip(targetRange, durationSmp, rhythm.value ? data.target_frame_map : undefined);
    preview.value = { file, label: title, rowsPa: data.rows_pa, frames,
      clip: clip && enabled.value.includes('tract_all') ? withImportedTractFrames(clip, frames) : clip };
    const destination = targetRange.choice;
    if (destination.stageClip && targetRange.startSmp === destination.startSmp &&
        targetRange.endSmp - targetRange.startSmp === destination.stageClip.lengthSmp) replacementTarget.value = destination;
    previewUrl.value = URL.createObjectURL(file);
    const alignment = data.align_mode === 'voqs'
      ? t('studio.vt.alignVoqs', { symbol: voqsSymbol.value, take: voqsTake.value?.id ?? '' })
      : data.align_mode === 'textgrid'
        ? t('studio.vt.alignTextGrid')
        : 'DTW';
    statusKind.value = 'info';
    status.value = t('studio.vt.statusSummary', { align: alignment, label: data.label, sec: (durationSmp / SAMPLE_RATE_HZ).toFixed(2) });
  } catch (error) {
    if (version === renderVersion) {
      statusKind.value = 'error';
      status.value = error instanceof Error ? error.message : t('studio.vt.errGeneric');
    }
  } finally { if (version === renderVersion) busy.value = false; }
}

async function savePreview(replace = false) {
  if (!preview.value || saving.value || (replace ? replaced.value : saved.value)) return;
  const result = preview.value;
  saving.value = true;
  try {
    if (replace && replacementTarget.value) {
      await props.replaceClip(result, replacementTarget.value);
      if (preview.value === result) replaced.value = true;
    } else {
      await props.save(result);
      if (preview.value === result) saved.value = true;
    }
  } catch (error) {
    statusKind.value = 'error';
    status.value = error instanceof Error ? error.message : t('studio.vt.errSaveFailed');
  } finally { saving.value = false; }
}

onBeforeUnmount(() => {
  renderVersion++;
  cancel?.abort();
  editor?.destroy();
  clearPreview();
});
</script>

<template>
  <details ref="panel" class="voice-transfer">
    <summary>{{ t('studio.vt.title') }}</summary>
    <fieldset :disabled="busy || saving" class="transfer-body">
      <section class="transfer-pair">
        <div class="transfer-field">
          <span class="transfer-field-label">{{ t('studio.vt.targetClip') }}</span>
          <CustomSelect
            :model-value="targetId"
            :options="targetOptions"
            :disabled="busy || saving"
            size="sm"
            :aria-label="t('studio.vt.targetClipAria')"
            @update:model-value="v => { targetId = String(v); }"
          />
        </div>
        <div v-if="target" class="transfer-range">
          <label>{{ t('studio.vt.targetIn') }}<input v-model.number="targetFrom" class="inp mono" type="number" min="0" :max="duration(target)" step="0.001" /></label>
          <label>{{ t('studio.vt.targetOut') }}<input v-model.number="targetTo" class="inp mono" type="number" min="0" :max="duration(target)" step="0.001" /></label>
        </div>
        <div class="transfer-field">
          <span class="transfer-field-label">{{ t('studio.vt.attrSource') }}</span>
          <CustomSelect
            :model-value="sourceKind"
            :options="SOURCE_KIND_OPTIONS"
            :disabled="busy || saving"
            size="sm"
            :aria-label="t('studio.vt.attrSourceAria')"
            @update:model-value="v => { sourceKind = v as 'clip' | 'voqs'; }"
          />
        </div>
        <div v-if="sourceKind === 'clip'" class="transfer-field">
          <span class="transfer-field-label">{{ t('studio.vt.sourceClip') }}</span>
          <CustomSelect
            :model-value="sourceId"
            :options="sourceOptions"
            :disabled="busy || saving"
            size="sm"
            :aria-label="t('studio.vt.sourceClipAria')"
            @update:model-value="v => { sourceId = String(v); }"
          />
        </div>
        <div v-if="sourceKind === 'clip' && source" class="transfer-range">
          <label>{{ t('studio.vt.sourceIn') }}<input v-model.number="sourceFrom" class="inp mono" type="number" min="0" :max="duration(source)" step="0.001" /></label>
          <label>{{ t('studio.vt.sourceOut') }}<input v-model.number="sourceTo" class="inp mono" type="number" min="0" :max="duration(source)" step="0.001" /></label>
        </div>
        <template v-if="sourceKind === 'voqs'">
          <div class="transfer-field">
            <span class="transfer-field-label">{{ t('studio.vt.voqsType') }}</span>
            <CustomSelect
              :model-value="voqsSymbol"
              :options="VOQS_SYMBOL_OPTIONS"
              :disabled="busy || saving"
              size="sm"
              :aria-label="t('studio.vt.voqsType')"
              @update:model-value="v => { voqsSymbol = String(v); }"
            />
          </div>
          <div v-if="voqs && voqs.takes.length > 1" class="transfer-field">
            <span class="transfer-field-label">{{ t('studio.vt.voqsSample') }}</span>
            <CustomSelect
              :model-value="voqsTake?.id ?? ''"
              :options="voqsTakeOptions"
              :disabled="busy || saving"
              size="sm"
              :aria-label="t('studio.vt.voqsSample')"
              @update:model-value="v => { voqsTakeId = String(v); }"
            />
          </div>
          <p>{{ t('studio.vt.voqsHeightNote') }}</p>
        </template>
      </section>
      <p v-if="!usable">{{ t('studio.vt.pickTwoHint') }}</p>
      <template v-else>
        <div class="transfer-checks" :aria-label="t('studio.vt.attrsAria')">
          <label v-for="group in visibleGroups" :key="group.id"><input v-model="enabled" type="checkbox" :value="group.id" :disabled="group.id === 'speaker' && !canBlendSpeaker" />{{ group.label }}</label>
          <label v-if="sourceKind === 'clip'"><input v-model="rhythm" type="checkbox" />{{ t('studio.vt.rhythm') }}<span v-if="rhythm">{{ t('studio.vt.rhythmTimeline') }}</span></label>
        </div>
        <p v-if="sourceKind === 'clip' && !canBlendSpeaker">{{ t('studio.vt.speakerNeedTwo') }}</p>
        <div class="transfer-field">
          <span class="transfer-field-label">{{ t('studio.vt.editCurve') }}</span>
          <CustomSelect
            :model-value="drawing"
            :options="drawingOptions"
            :disabled="busy || saving"
            size="sm"
            :aria-label="t('studio.vt.editCurve')"
            @update:model-value="v => { drawing = v as Group; }"
          />
        </div>
        <canvas ref="canvas" :aria-label="t('studio.vt.curveAria')" />
        <div class="transfer-actions">
          <button type="button" class="btn xs" @click="resetDrawing(null)">{{ t('studio.vt.curveRamp') }}</button>
          <button type="button" class="btn xs" @click="resetDrawing(1)">{{ t('studio.vt.curveFull') }}</button>
          <button type="button" class="btn xs" @click="resetDrawing(0)">{{ t('studio.vt.curveZero') }}</button>
        </div>
        <p>{{ t('studio.vt.curveHint') }}</p>
        <div class="transfer-checks"><label><input v-model="voicingGate" type="checkbox" />{{ t('studio.vt.voicingGate') }}</label></div>
        <p>{{ sourceKind === 'voqs' ? t('studio.vt.voqsPreserveHint') : alignedBoundaries.length ? t('studio.vt.alignedAnchors', { count: alignedBoundaries.length }) : t('studio.vt.dtwAlignHint') }}</p>
      </template>
      <button type="button" class="btn sm primary" :disabled="!allowRender" @click="render">{{ busy ? t('studio.vt.rendering') : t('studio.vt.renderBtn') }}</button>
    </fieldset>
    <div v-if="busy" class="transfer-actions">
      <button type="button" class="btn xs danger" @click="cancelRender">{{ t('studio.vt.cancelBtn') }}</button>
    </div>
    <div v-if="status || previewUrl" class="transfer-results" aria-live="polite">
      <p v-if="status" :class="{ 'transfer-status-error': statusKind === 'error' }">{{ status }}</p>
      <audio v-if="previewUrl" :src="previewUrl" controls preload="metadata" />
      <div v-if="previewUrl" class="transfer-actions">
        <button type="button" class="btn xs" :disabled="saved || saving" @click="savePreview()">{{ saved ? t('studio.vt.savedAsset') : t('studio.vt.saveAsset') }}</button>
        <button v-if="replacementTarget" type="button" class="btn xs primary" :disabled="replaced || saving"
          @click="savePreview(true)">{{ replaced ? t('studio.vt.replacedClip') : t('studio.vt.replaceClip') }}</button>
      </div>
      <p v-if="previewUrl && target?.stageClip && !replacementTarget">{{ t('studio.vt.splitWritebackHint') }}</p>
    </div>
  </details>
</template>

<style scoped>
.voice-transfer {
  border-top: 1px solid var(--border);
  padding: 8px 0;
  --vm-canvas-bg: var(--app);
  --vm-grid-line: color-mix(in srgb, var(--border) 68%, transparent);
  --vm-muted: var(--muted);
  --vm-wave-color: color-mix(in srgb, var(--wave, var(--accent)) 32%, transparent);
  --vm-gate-block: color-mix(in srgb, var(--danger) 18%, transparent);
  --vm-curve-raw: color-mix(in srgb, var(--violet) 74%, transparent);
  --vm-curve-eff: var(--accent);
  --vm-curve-fill: var(--selection);
  --vm-knot-fill: var(--panel);
  --vm-knot-stroke: var(--accent);
  --vm-knot-active: var(--warning);
}
summary { cursor: pointer; font-weight: 600; padding-block: 4px; color: var(--text); }
.transfer-body, .transfer-results, .transfer-pair { display: grid; gap: 7px; min-width: 0; }
.transfer-body { margin: 6px 0 0; border: 0; padding: 0; }
.transfer-results { margin-top: 8px; }
.transfer-field, .transfer-range label { display: grid; gap: 3px; min-width: 0; }
.transfer-field-label, .transfer-range label { font-size: 0.875rem; color: var(--muted); }
.transfer-range { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.transfer-range .inp { width: 100%; min-width: 0; box-sizing: border-box; }
.transfer-checks, .transfer-actions { display: flex; gap: 5px 8px; flex-wrap: wrap; align-items: center; }
.transfer-checks label { display: flex; align-items: center; gap: 4px; font-size: 0.875rem; cursor: pointer; }
.transfer-checks input { margin: 0; accent-color: var(--accent); }
.transfer-status-error { color: var(--danger); font-weight: 600; }
p { color: var(--muted); margin: 0; line-height: 1.45; font-size: 0.875rem; }
canvas { display: block; width: 100%; height: 134px; border-radius: var(--r-ctrl); border: 1px solid var(--border); touch-action: none; }
audio { width: 100%; height: 30px; }
</style>

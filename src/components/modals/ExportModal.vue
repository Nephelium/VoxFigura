<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { formatSubtitleRows, stringifyTextGrid, exportPitchTier, exportTextGrid, SAMPLE_RATE_HZ } from '@vocalcut/core';
import { tractRecordToArray19, useWorkbenchStore } from '@/stores/workbench';
import {
  annotationSource,
  referenceForClip,
  renderSpeakerF0,
  resolveEffectiveAnnotationSpeakerWav,
} from '@/components/research/annotation-reference-context';
import { synthesizeClipBySentences } from '@/components/research/sentence-synthesis';
import { textPoseSource } from '@/data/ipa-pose-source';
import { speakerReferenceId, speakerReferenceRevision } from '@/data/synthesis-speaker';
import { synthesisGainMode, voiceRenderMode } from '@/data/voice-renderer';
import { m27Session } from '@/components/research/m27-session';
import {
  annotationExportPlan,
  buildAnnotationTimeSeriesCsv,
  buildM27ReconstructionTimeSeriesCsv,
  type TimeSeriesSamplingMode,
} from '@/data/research-timeseries-csv';
import { stageSubtitleRows } from './stage-subtitles';
import { stageLayer } from '@/components/studio/nle-timeline';
import StageMovieExport from '@/components/studio/StageMovieExport.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { encodeWavFromAudioBuffer, triggerDownload } from './download';
import { exportOptions, type ExportOptionEntry } from './export-options';
import { resolveExportAudioBuffer, resolveWavExportReadiness } from './export-wav';
import { t } from '@/i18n';

const store = useWorkbenchStore();
const workspace = computed(() => store.exportModalWorkspace.value);
const project = computed(() => store.project.value);
const research = computed(() => workspace.value === 'research');
const arrangement = store.arrangerExportSource;
const exportClip = computed(() => arrangement.value
  ? arrangement.value.clip
  : project.value.clips[store.activeClipId.value]);
const exportAudio = computed(() => resolveExportAudioBuffer({
  arrangementAudio: arrangement.value?.audio,
  hasArrangement: Boolean(arrangement.value),
  researchTab: store.researchTab.value,
  lastAudioBuffer: store.lastAudioBuffer.value,
  annotationAudioBuffer: store.annotationAudioBuffer.value,
  m27DecodedBuffer: m27Session.decodedBuffer.value,
}));
const wavReadiness = computed(() => resolveWavExportReadiness({
  audioBuffer: exportAudio.value,
  isResearch: research.value,
  hasArrangement: Boolean(arrangement.value),
  clip: exportClip.value,
}));
const wavExporting = ref(false);
let wavRequest: AbortController | undefined;
const visibleOptions = computed(() => exportOptions.filter(item => {
  const arrangerScoreFormat = item.kind === 'mid' || item.kind === 'vsqx' || item.kind === 'svp';
  if (arrangement.value) {
    if (item.kind === 'mid') return Boolean(arrangement.value.exportMidi);
    if (item.kind === 'vsqx') return Boolean(arrangement.value.exportVsqx);
    if (item.kind === 'svp') return Boolean(arrangement.value.exportSvp);
    return item.kind === 'vcproj' || (!!arrangement.value.clip && (item.kind === 'textgrid' || item.kind === 'pitchtier'));
  }
  if (arrangerScoreFormat) return false;
  const stageFormat = item.kind === 'ass' || item.kind === 'srt';
  return research.value ? !stageFormat : stageFormat || item.kind === 'vcproj';
}));
const arrangementAudioFormats = computed<ReadonlyArray<SelectOption<'wav' | 'mp3'>>>(() => [
  { value: 'wav', label: t('modal.export.fmtWav') },
  { value: 'mp3', label: t('modal.export.fmtMp3') },
]);
const format = ref<'wav'|'mp3'>('wav');
const exporting = ref(false);
let audioRequest: AbortController | undefined;
watch(workspace, () => {
  audioRequest?.abort();
  wavRequest?.abort();
});
onBeforeUnmount(() => {
  audioRequest?.abort();
  wavRequest?.abort();
});
async function saveArrangement(separate: boolean, vocal=false) {
  const source = arrangement.value;
  if (!source?.renderAudio || exporting.value) return;
  const request = new AbortController();
  audioRequest = request;
  exporting.value = true;
  const extension = format.value;
  try {
    const blob = vocal && source.renderVoice ? await source.renderVoice(extension,request.signal) : await source.renderAudio(extension,separate,request.signal);
    request.signal.throwIfAborted();
    triggerDownload(
      blob,
      project.value.name + (vocal
        ? `-${t('modal.export.suffixVocal')}.${extension}`
        : separate
          ? `-${t('modal.export.suffixStems')}.zip`
          : `-${t('modal.export.suffixMix')}.${extension}`),
    );
  } catch (error) {
    if (!request.signal.aborted) store.pushToast(error instanceof Error ? error.message : t('modal.export.failed'),'warning');
  } finally { exporting.value = false; }
}
const modalCard = ref<HTMLElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);
const movieExportRef = ref<{ isBusy: () => boolean } | null>(null);
const activeHelp = shallowRef<{ option: ExportOptionEntry; anchor: HTMLButtonElement } | null>(null);
const helpPosition = ref<CSSProperties>({});
let previousFocus: HTMLElement | null = null;
let dismissTimer: number | undefined;

function requestCloseExport(): void {
  if (exporting.value || wavExporting.value || movieExportRef.value?.isBusy()) {
    const confirmed = window.confirm(t('modal.export.confirmAbort'));
    if (!confirmed) return;
  }
  store.closeExportModal();
}

function positionHelp(): void {
  if (!activeHelp.value || !modalCard.value) return;
  const row = activeHelp.value.anchor.getBoundingClientRect();
  const dialog = modalCard.value.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const scale = store.pageScale.value;
  const inset = 12;
  const gap = 8;
  const minWidth = 320;
  const maxWidth = Math.max(420, 440 * scale);
  const rightSpace = clientWidth - dialog.right - gap - inset;
  const leftSpace = dialog.left - gap - inset;
  const sideSpace = Math.max(leftSpace, rightSpace);
  const beside = sideSpace >= Math.max(minWidth, minWidth * scale);
  const onRight = rightSpace >= leftSpace;
  const inlineSpace = Math.max(minWidth, clientWidth / 2 - inset - gap);
  const width = Math.min(maxWidth, beside ? sideSpace : inlineSpace, clientWidth - 2 * inset);
  const left = beside
    ? onRight ? dialog.right + gap : dialog.left - gap - width
    : clientWidth - inset - width;

  const below = beside ? row.top : row.bottom + gap;
  const above = beside ? row.bottom : row.top - gap;
  const alignTop = clientHeight - below >= above;
  const edge = Math.max(inset, alignTop ? below : clientHeight - above);
  helpPosition.value = {
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${clientHeight - edge - inset}px`,
    [alignTop ? 'top' : 'bottom']: `${edge}px`,
  };
}

function cancelHelpDismissal(): void {
  window.clearTimeout(dismissTimer);
}

function hideHelp(): void {
  cancelHelpDismissal();
  activeHelp.value = null;
}

function showHelp(option: ExportOptionEntry, event: Event): void {
  const anchor = event.currentTarget as HTMLButtonElement;
  if (event.type === 'focus' && !anchor.matches(':focus-visible')) return;
  cancelHelpDismissal();
  activeHelp.value = { option, anchor };
  positionHelp();
}

function scheduleHelpDismissal(event: Event): void {
  if (!activeHelp.value) return;
  const { anchor } = activeHelp.value;
  if (event.type === 'blur' && anchor.matches(':hover')) return;
  if (event.type === 'pointerleave' && anchor.matches(':focus-visible')) return;
  cancelHelpDismissal();
  dismissTimer = window.setTimeout(hideHelp, 220);
}

function dismissHelpOnEscape(event: KeyboardEvent): void {
  if (!activeHelp.value) return;
  event.stopPropagation();
  hideHelp();
}

watch(workspace, (value, previous) => {
  hideHelp();
  if (value === 'research' || value === 'studio') {
    if (!previous) previousFocus = document.activeElement as HTMLElement | null;
    closeButton.value?.focus({ preventScroll: true });
  } else {
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
  }
}, { flush: 'post' });
watch(store.pageScale, positionHelp, { flush: 'post' });
onMounted(() => {
  window.addEventListener('resize', positionHelp);
  window.addEventListener('vocalcut:request-close-export', requestCloseExport);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', positionHelp);
  window.removeEventListener('vocalcut:request-close-export', requestCloseExport);
  cancelHelpDismissal();
});

function annotationOptions(clip: import('@vocalcut/core').Clip) {
  const current = project.value;
  const extras = store.currentTractExtras.value;
  return {
    project: current, clip, useProjectControls: !arrangement.value && clip.id === store.activeClipId.value,
    speakerBaseF0Hz: renderSpeakerF0(),
    reference: arrangement.value ? undefined : referenceForClip(current, clip, store.annotationTractFrames.value),
    fallbackTract19: tractRecordToArray19(store.currentTractParams.value),
    fallbackLipWidth: extras.lip_width, fallbackLarynxHeight: extras.larynx_height,
    synthMode: voiceRenderMode.value,
  };
}

function buildTimeSeriesContent(mode: TimeSeriesSamplingMode): string | null {
  const current = project.value;
  const activeVoice = current.voices[store.activeVoiceId.value];
  const preferM27 = !arrangement.value && m27Session.rows.value.length > 0 &&
    (store.researchTab.value === 'm27' || !exportClip.value?.syllable_order.length);

  if (preferM27) {
    const res = buildM27ReconstructionTimeSeriesCsv({
      rows50HzPa: m27Session.rows.value,
      mode,
      speaker: activeVoice?.speaker ?? 'JD2',
      clipId: (m27Session.sourceName.value || current.id).replace(/\.[^.]+$/, ''),
      f0RefHz: activeVoice?.f0_ref_hz ?? 165,
      textGrid: m27Session.sourceTextGrid.value,
      anim: m27Session.anim.value,
    });
    if (!res.ok) {
      store.pushToast(res.hint, 'warning');
      return null;
    }
    store.pushToast(t('modal.export.exportedM27Csv', { count: res.rowCount }), 'success');
    return res.csv;
  }

  const clip = exportClip.value;
  if (!clip) {
    store.pushToast(t('modal.export.noPhraseOrTrack'), 'warning');
    return null;
  }
  const res = buildAnnotationTimeSeriesCsv({ ...annotationOptions(clip), mode });
  if (!res.ok) {
    store.pushToast(res.hint, 'warning');
    return null;
  }
  store.pushToast(t('modal.export.exportedSeriesCsv', { count: res.rowCount }), 'success');
  return res.csv;
}

function saveOriginalGrid() {
  const grid = arrangement.value?.originalGrid;
  if (grid) triggerDownload(new Blob([stringifyTextGrid(grid)], {type:'text/plain;charset=utf-8'}), `${project.value.name}-${t('modal.export.suffixOrigGrid')}.TextGrid`);
}
async function saveWavOnDemand(filenameBase: string, suffix: string): Promise<void> {
  if (exportAudio.value) {
    triggerDownload(encodeWavFromAudioBuffer(exportAudio.value), `${filenameBase}.${suffix}`);
    return;
  }
  if (wavReadiness.value !== 'synthesize' || wavExporting.value) return;
  const clip = exportClip.value;
  const currentProject = project.value;
  if (!clip) return;
  const request = new AbortController();
  wavRequest = request;
  wavExporting.value = true;
  try {
    const source = annotationSource.value?.projectId === currentProject.id
      && annotationSource.value.baseline.id === clip.id
      ? annotationSource.value
      : null;
    const effectiveSpkWav = resolveEffectiveAnnotationSpeakerWav(
      store.customSpeakerAudioBase64.value,
      source,
      speakerReferenceRevision.value,
      speakerReferenceId.value,
    );
    const buffer = await synthesizeClipBySentences(
      store,
      clip,
      {
        annotation: true,
        mode: voiceRenderMode.value,
        clipId: clip.id,
        audioGain: synthesisGainMode.value,
        cacheWaveform: false,
        returnControlTrack: false,
        speakerWavBase64: effectiveSpkWav,
        ipaPoseSource: textPoseSource.value,
        referenceTrack: referenceForClip(currentProject, clip, store.annotationTractFrames.value),
      },
      () => !request.signal.aborted && store.project.value.id === currentProject.id && store.activeClipId.value === clip.id,
    );
    if (request.signal.aborted) return;
    if (!buffer) {
      store.pushToast(t('modal.export.failed'), 'warning');
      return;
    }
    if (store.project.value.id === currentProject.id && store.activeClipId.value === clip.id) {
      store.annotationAudioBuffer.value = buffer;
      store.annotationAudioOffsetSmp.value = clip.start_smp;
      store.lastAudioBuffer.value = buffer;
    }
    triggerDownload(encodeWavFromAudioBuffer(buffer), `${filenameBase}.${suffix}`);
  } catch (error) {
    if (!request.signal.aborted) {
      store.pushToast(error instanceof Error ? error.message : t('modal.export.failed'), 'warning');
    }
  } finally {
    if (wavRequest === request) wavRequest = undefined;
    wavExporting.value = false;
  }
}

function save({ kind, suffix }: ExportOptionEntry): void {
  const current = project.value;
  if (kind === 'mid' || kind === 'vsqx' || kind === 'svp') {
    try {
      const builder = kind === 'mid'
        ? arrangement.value?.exportMidi
        : kind === 'vsqx'
          ? arrangement.value?.exportVsqx
          : arrangement.value?.exportSvp;
      const file = builder?.();
      if (file) triggerDownload(file, (current.name || current.id) + '.' + suffix);
    } catch (error) {
      const label = kind === 'mid' ? 'MIDI' : kind === 'vsqx' ? 'VSQX' : 'SVP';
      store.pushToast(error instanceof Error ? error.message : t('modal.export.formatFailed', { label }), 'warning');
    }
    return;
  }
  if (kind === 'wav') {
    void saveWavOnDemand(current.name || current.id, suffix);
    return;
  }
  let payload: Blob;
  if (kind === 'vcproj') {
    payload = new Blob([store.exportProjectJson()], { type: 'application/json' });
  } else {
    let content: string;
    if (kind === 'srt' || kind === 'ass') {
      const rows = stageSubtitleRows(current, store.activeClipId.value);
      if (!rows.length) return store.pushToast(t('modal.export.noSubtitleSyllables'), 'warning');
      content = formatSubtitleRows(current, kind, rows, { includeIpa: stageLayer(current, 'v3')?.style?.show_ipa !== false });
    } else if (kind === 'csv_50hz' || kind === 'csv_norm10') {
      const csvText = buildTimeSeriesContent(kind === 'csv_50hz' ? '50hz' : 'norm10');
      if (!csvText) return;
      content = csvText;
    } else if (kind === 'csv') {
      const p = store.currentTractParams.value;
      const g = store.currentGlottisParams.value;
      const m = store.currentMetrics.value;
      const row = { playhead_smp: store.playheadSmp.value, f0_ctl_hz: g.f0_hz, pressure_pa: g.pr_pa, metric_source: m.source, amin_cm2: m.amin_cm2, f1_hz: m.f1_hz, f2_hz: m.f2_hz, ...p };
      content = '\uFEFF' + [Object.keys(row).join(','), Object.values(row).join(',')].join('\n');
    } else if (kind === 'pitchtier') {
      const clip = exportClip.value;
      if (!clip) return store.pushToast(t('modal.export.noPhrase'), 'warning');
      const syllables = clip.syllable_order.map(id => clip.syllables[id]).filter(Boolean);
      if (!syllables.length) return store.pushToast(t('modal.export.noSyllables'), 'warning');
      const plan = annotationExportPlan(annotationOptions(clip));
      if (!plan.ok) return store.pushToast(plan.error.hint, 'warning');
      const points = plan.value.f0_hz.flatMap((hz, i) => hz > 0 ? [{ time_s: clip.start_smp / SAMPLE_RATE_HZ + i / plan.value.step_hz, f0_hz: hz }] : []);
      content = exportPitchTier(points, clip.start_smp / SAMPLE_RATE_HZ, clip.end_smp / SAMPLE_RATE_HZ);
    } else {
      if (arrangement.value) {
        const clip = exportClip.value;
        if (!clip) return store.pushToast(t('modal.export.noTrackAnnotation'), 'warning');
        content = exportTextGrid({ ...current, clips: { [clip.id]: clip }, clip_order: [clip.id] });
      } else {
        content = exportTextGrid(current);
      }
    }
    const isCsv = kind === 'csv' || kind === 'csv_50hz' || kind === 'csv_norm10';
    payload = new Blob([content], { type: isCsv ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' });
  }
  triggerDownload(payload, (current.name || current.id) + '.' + suffix);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="workspace === 'studio' || workspace === 'research'" class="export-modal-mask" role="dialog" aria-modal="true" aria-labelledby="artifact-title" @click.self="requestCloseExport" @keydown.esc="dismissHelpOnEscape">
      <section ref="modalCard" class="export-modal-card output-dialog">
        <header class="p-head">
          <strong id="artifact-title">{{ research ? t('modal.export.titleResearch') : t('modal.export.titleStudio') }}</strong>
          <button ref="closeButton" type="button" class="btn xs icon-only" :aria-label="t('modal.export.closeAria')" @click="requestCloseExport"><IconSvg name="close" :size="14" /></button>
        </header>
        <div class="p-body output-options" @scroll.passive="positionHelp">
          <div class="output-intro">
            <p class="output-name">{{ project.name }}</p>
            <p class="output-hint"><IconSvg name="info" :size="13" />{{ t('modal.export.hoverHint') }}</p>
          </div>
          <div v-if="arrangement?.renderAudio" class="arrangement-audio">
            <div class="arrangement-fmt-field">
              <span class="arrangement-fmt-label">{{ t('modal.export.audioFormat') }}</span>
              <CustomSelect
                :model-value="format"
                :options="arrangementAudioFormats"
                :disabled="exporting"
                size="sm"
                :aria-label="t('modal.export.audioFormatAria')"
                @update:model-value="v => { format = v as 'wav' | 'mp3'; }"
              />
            </div>
            <button class="btn primary" :disabled="exporting" @click="saveArrangement(false)">{{ t('modal.export.exportMaster') }}</button>
            <button v-if="arrangement.renderVoice" class="btn" :disabled="exporting" @click="saveArrangement(false,true)">{{ t('modal.export.exportVocalOnly') }}</button>
            <button class="btn" :disabled="exporting" @click="saveArrangement(true)">{{ t('modal.export.exportStemsZip') }}</button>
            <button v-if="arrangement.originalGrid" class="btn" @click="saveOriginalGrid">{{ t('modal.export.saveOrigTextGrid') }}</button>
            <small role="status">{{ exporting ? t('modal.export.rendering') : t('modal.export.arrangerHint') }}</small>
          </div>
          <button
            v-for="option in visibleOptions"
            :key="option.kind"
            type="button"
            class="output-option"
            :aria-disabled="option.kind === 'wav' && (wavReadiness === 'unavailable' || wavExporting) ? 'true' : undefined"
            :aria-describedby="activeHelp?.option.kind === option.kind ? 'export-option-help' : undefined"
            @pointerenter="showHelp(option, $event)"
            @pointerleave="scheduleHelpDismissal"
            @focus="showHelp(option, $event)"
            @blur="scheduleHelpDismissal"
            @click="save(option)"
          >
            <span class="output-suffix mono">{{ option.badge }}</span>
            <span>
              <strong>{{ option.label }}</strong>
              <small>{{
                option.kind === 'wav'
                  ? (wavExporting
                    ? t('modal.export.wavSynthesizing')
                    : wavReadiness === 'ready'
                      ? option.detail
                      : wavReadiness === 'synthesize'
                        ? t('modal.export.wavOnDemand')
                        : t('modal.export.wavNeedAudio'))
                  : option.detail
              }}</small>
            </span>
            <IconSvg name="download" :size="14" />
          </button>
          <StageMovieExport v-if="!research" ref="movieExportRef" />
        </div>
      </section>
      <div
        v-if="activeHelp"
        id="export-option-help"
        class="output-help"
        role="tooltip"
        :style="helpPosition"
        @pointerenter="cancelHelpDismissal"
        @pointerleave="scheduleHelpDismissal"
      >
        <div class="output-help-card">
          <header class="output-help-head">
            <strong>{{ activeHelp.option.label }}</strong>
            <code>.{{ activeHelp.option.suffix }}</code>
          </header>
          <dl class="output-help-body">
            <dt>{{ t('modal.export.helpFormat') }}</dt>
            <dd>{{ activeHelp.option.help.format }}</dd>
            <dt>{{ t('modal.export.helpData') }}</dt>
            <dd><p v-for="item in activeHelp.option.help.data" :key="item">{{ item }}</p></dd>
            <dt>{{ t('modal.export.helpUse') }}</dt>
            <dd>{{ activeHelp.option.help.use }}</dd>
            <dt>{{ t('modal.export.helpReimport') }}</dt>
            <dd>{{ activeHelp.option.help.reimport }}</dd>
          </dl>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.arrangement-audio { display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:8px 0 }
.arrangement-audio small { width:100%; color:var(--muted) }
.arrangement-fmt-field { display:flex; align-items:center; gap:6px; }
.arrangement-fmt-label { font-size:0.916667rem; color:var(--muted); white-space:nowrap; }
.output-dialog { max-width: 540px; }
.output-options { display: grid; gap: 7px; padding: 14px; }
.output-intro { display: grid; gap: 4px; margin-bottom: 3px; }
.output-name { margin: 0; font-weight: 650; }
.output-hint { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--muted); font-size: 0.916667rem; }
.output-hint svg { flex: none; }
.output-option { display: grid; grid-template-columns: 82px 1fr 16px; gap: 12px; align-items: center; background: var(--ctrl-bg); color: var(--text); border: 1px solid var(--border); border-radius: var(--r-ctrl); padding: 10px; text-align: left; }
.output-option:not([aria-disabled="true"]) { cursor: pointer; }
.output-option[aria-describedby] { border-color: var(--accent); background: var(--selected); }
.output-option[aria-disabled="true"] { opacity: .65; cursor: default; }
.output-suffix { color: var(--accent); font-size: 0.875rem; white-space: nowrap; }
.output-option small { display: block; margin-top: 3px; color: var(--muted); font-size: 0.916667rem; line-height: 1.55; }
.output-help { position: absolute; display: flex; flex-direction: column; z-index: var(--z-popover); }
.output-help-card {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  user-select: text;
  font-size: 1rem;
  color: var(--text);
  background: var(--popover-bg);
  backdrop-filter: var(--glass-backdrop);
  border: 1px solid var(--panel-border);
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
}
.output-help-head { display: flex; gap: 8px 12px; justify-content: space-between; flex-wrap: wrap; align-items: baseline; padding: 11px 14px; border-bottom: 1px solid var(--border); }
.output-help-head code { color: var(--accent); font-size: 0.9em; }
.output-help-body { margin: 0; padding: 11px 14px 14px; line-height: 1.6; overflow-wrap: anywhere; }
.output-help-body dt { font-weight: 650; }
.output-help-body dt:not(:first-child) { margin-top: 8px; }
.output-help-body dd { margin: 2px 0 0; }
.output-help-body p { margin: 0; }
.output-help-body p + p { margin-top: 4px; }
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Clip } from '@vocalcut/core';
import { t } from '@/i18n';
import { metricsFromVtlSnapshot } from '@/data/vtl-acoustic';
import {
  DEFAULT_TRACT_EXTRAS,
  cloneTractExtras,
  computeAnalyticalMetrics,
  useWorkbenchStore,
  type GlottisM27Params,
  type TractDelta,
  type TractParamName,
  type TractPoseExtras,
} from '@/stores/workbench';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import VocalTractViewport from '@/components/common/VocalTractViewport.vue';
import TransferFunctionChart from '@/components/explore/TransferFunctionChart.vue';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { sendTextToSynthesis } from '@/data/workspace-transfer';
import { EXPLORE_CASES, type ExplorePose } from './cases';
import { normalizeSourceIpa, stripVoqsTagsForPreview } from './explore-content';
import {
  useExploreAudio,
  type ExploreSide,
  type SourceSoundState,
} from './use-explore-audio';
import * as cardSession from '@/components/phonetic-card/session';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    activeFillSlot?: 'A' | 'B';
  }>(),
  {
    active: true,
    activeFillSlot: 'A',
  },
);

const emit = defineEmits<{
  'update:active-fill-slot': [side: 'A' | 'B'];
  'clear-slots': [];
}>();

const wb = useWorkbenchStore();

type CompareLayoutMode = 'side' | 'stack' | 'overlay';
type PlotDisplayMode = 'off' | 'spectrum' | 'area' | 'vowels';

const compareLayoutOptions = computed<SelectOption[]>(() => [
  { value: 'side', label: t('explore.compare.layoutSide') },
  { value: 'stack', label: t('explore.compare.layoutStack') },
  { value: 'overlay', label: t('explore.compare.layoutOverlay') },
]);
const plotDisplayOptions = computed<SelectOption[]>(() => [
  { value: 'off', label: t('explore.compare.plotOff') },
  { value: 'spectrum', label: t('explore.compare.plotSpectrum') },
  { value: 'area', label: t('explore.compare.plotArea') },
  { value: 'vowels', label: t('explore.compare.plotVowels') },
]);
const topicOptions = computed<SelectOption<number>[]>(() =>
  EXPLORE_CASES.map((item, index) => ({
    value: index,
    label: item.chip,
  })),
);

const activeCaseIndex = ref(0);
const activeCase = computed(() => EXPLORE_CASES[activeCaseIndex.value] ?? EXPLORE_CASES[0]);
const compareLayout = ref<CompareLayoutMode>('overlay');
const plotDisplayMode = ref<PlotDisplayMode>('spectrum');
const overlayListenSide = ref<ExploreSide>('A');
const overlayShowHead = ref(true);
const morphPct = ref(0);
const sourceSound = ref<SourceSoundState | null>(null);
const contrastIpa = ref('');
const sourceDurationScale = ref(1);

const poseEditedA = ref(false);
const poseEditedB = ref(false);
const poseA = ref<Record<TractParamName, number>>(extractTractFromExplorePose(EXPLORE_CASES[0].poseA));
const poseB = ref<Record<TractParamName, number>>(extractTractFromExplorePose(EXPLORE_CASES[0].poseB));
const extrasA = ref<TractPoseExtras>(cloneTractExtras(DEFAULT_TRACT_EXTRAS));
const extrasB = ref<TractPoseExtras>(cloneTractExtras(DEFAULT_TRACT_EXTRAS));

const sideCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.04, pan: [0, 0] });
const stackCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.12, pan: [0, -0.04] });
const overlayCamera = ref<{ zoom: number; pan: [number, number] }>({ zoom: 1.06, pan: [0, 0] });

function extractTractFromExplorePose(ep: ExplorePose): Record<TractParamName, number> {
  return {
    HX: ep.HX ?? 0.5, HY: ep.HY ?? -5.0, JX: ep.JX ?? -0.1, JA: ep.JA ?? -4.2,
    LP: ep.LP ?? 0.1, LD: ep.LD ?? 0.9, VS: ep.VS ?? 0.5, VO: ep.VO ?? -0.06,
    TCX: ep.TCX ?? 0.4, TCY: ep.TCY ?? -1.8, TTX: ep.TTX ?? 3.6, TTY: ep.TTY ?? -1.1,
    TBX: ep.TBX ?? 1.8, TBY: ep.TBY ?? -0.7, TRX: ep.TRX ?? -2.0, TRY: ep.TRY ?? -3.0,
    TS1: ep.TS1 ?? 0.2, TS2: ep.TS2 ?? 0.1, TS3: ep.TS3 ?? 0.14,
  };
}

function extractGlottisFromExplorePose(ep: ExplorePose): GlottisM27Params {
  return {
    f0_hz: ep.F0 ?? 160,
    pr_pa: ep.PR ?? 800,
    xb_cm: ep.XB ?? 0.04,
    xt_cm: ep.XT ?? 0.04,
    ca_cm2: ep.CA ?? 0.018,
    lag_rad: ep.LAG ?? 1.2,
    ra: ep.RA ?? 0.6,
    ps: ep.PS ?? 0.05,
    fl: ep.FL ?? 0,
    shim: ep.SHIM ?? 0,
  };
}

const showPhonationDemo = computed(() => !sourceSound.value && activeCase.value.id === 'phonation');
const referenceSamples = computed(() =>
  activeCase.value.id === 'swan'
    ? { a: 'suan_mandarin', b: 'swan_english' }
    : { a: 'phonation_a', b: 'phonation_a' },
);

let syncCompareSeq = 0;
async function syncCompareStatesToStore(): Promise<void> {
  const seq = ++syncCompareSeq;
  if (wb.engineStatus.value !== 'python-vtl' && wb.engineStatus.value !== 'wasm-vtl') return;
  try {
    const spk = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
    const [stA, stB] = await Promise.all([
      wb.requestVtlPose(poseA.value, spk, extrasA.value, true),
      wb.requestVtlPose(poseB.value, spk, extrasB.value, true),
    ]);
    if (seq !== syncCompareSeq) return;
    if (stA) cardSession.exploreCompareStateA.value = stA;
    if (stB) cardSession.exploreCompareStateB.value = stB;
  } catch {
    // Ignore transient pose resolution failures
  }
}

function applyMorph(pct: number): void {
  morphPct.value = pct;
  cardSession.exploreMorphPct.value = pct;
  const t = Math.max(0, Math.min(1, pct / 100));
  const mixed: Record<TractParamName, number> = { ...poseA.value };
  for (const key of Object.keys(poseA.value) as TractParamName[]) {
    mixed[key] = Number((poseA.value[key] * (1 - t) + poseB.value[key] * t).toFixed(3));
  }
  wb.currentTractParams.value = mixed;
  wb.currentMetrics.value = computeAnalyticalMetrics(mixed);
}

const audio = useExploreAudio({
  wb,
  activeCase,
  showPhonationDemo,
  referenceSamples,
  sourceSound,
  contrastIpa,
  morphPct,
  poseEditedA,
  poseEditedB,
  sourceDurationScale,
  overlayListenSide,
  poseA,
  poseB,
  extrasA,
  extrasB,
  applyMorph,
  syncCompareStatesToStore,
  extractGlottisFromExplorePose,
});

const contrastLabel = computed(() =>
  contrastIpa.value ? t('explore.compare.sideBLabel', { ipa: contrastIpa.value }) : activeCase.value.labelB,
);
const sourceReference = computed(() =>
  sourceSound.value ? '' : referenceSamples.value.a,
);
const isMorphVisualActive = computed(() => morphPct.value > 0 && morphPct.value < 100);
const displayPoseA = computed(() =>
  audio.animatedPose.value && audio.animatedSide.value === 'A' ? audio.animatedPose.value : poseA.value,
);
const displayPoseB = computed(() =>
  audio.animatedPose.value && audio.animatedSide.value === 'B' ? audio.animatedPose.value : poseB.value,
);

const metricsA = computed(() =>
  cardSession.exploreCompareStateA.value
    ? metricsFromVtlSnapshot(cardSession.exploreCompareStateA.value, computeAnalyticalMetrics(poseA.value))
    : computeAnalyticalMetrics(poseA.value),
);
const metricsB = computed(() =>
  cardSession.exploreCompareStateB.value
    ? metricsFromVtlSnapshot(cardSession.exploreCompareStateB.value, computeAnalyticalMetrics(poseB.value))
    : computeAnalyticalMetrics(poseB.value),
);
const metricsCur = computed(() => computeAnalyticalMetrics(wb.currentTractParams.value));

const diffOrgans = computed<string[]>(() => {
  const out: string[] = [];
  if (Math.abs(poseA.value.LP - poseB.value.LP) > 0.22 || Math.abs(poseA.value.LD - poseB.value.LD) > 0.22) out.push('lips');
  if (Math.abs(poseA.value.TCX - poseB.value.TCX) > 0.5 || Math.abs(poseA.value.TCY - poseB.value.TCY) > 0.35) out.push('tongue_body');
  if (Math.abs(poseA.value.VO - poseB.value.VO) > 0.2) out.push('velum');
  return out;
});

function selectExploreCase(idx: number): void {
  audio.stopPhonation();
  activeCaseIndex.value = idx;
  emit('clear-slots');
  const c = EXPLORE_CASES[idx] ?? EXPLORE_CASES[0];
  sourceSound.value = null;
  contrastIpa.value = '';
  poseEditedA.value = false;
  poseEditedB.value = false;
  poseA.value = extractTractFromExplorePose(c.poseA);
  poseB.value = extractTractFromExplorePose(c.poseB);
  extrasA.value = cloneTractExtras(c.extrasA);
  extrasB.value = cloneTractExtras(c.extrasB);
  morphPct.value = 0;

  cardSession.exploreMode.value = 'compare';
  cardSession.exploreActiveCaseId.value = c.id;
  cardSession.exploreWordLabel.value = c.word;
  cardSession.exploreIpaLabel.value = c.ipaA ?? c.ipa;
  cardSession.exploreCompareLabelB.value = c.labelB;
  cardSession.exploreCompareIpaB.value = c.ipaB ?? c.ipa;
  cardSession.exploreComparePoseA.value = { ...poseA.value };
  cardSession.exploreComparePoseB.value = { ...poseB.value };
  wb.currentTractParams.value = { ...poseA.value };
  wb.currentMetrics.value = computeAnalyticalMetrics(poseA.value);
  void syncCompareStatesToStore();
}

async function pinSideFromExternal(
  side: 'A' | 'B',
  ipa: string,
  label: string,
  autoPlay = true,
  preRendered?: { buffer?: AudioBuffer; clip?: Clip },
): Promise<void> {
  const phones = splitIpaToPhonemes(normalizeSourceIpa(stripVoqsTagsForPreview(ipa)));
  if (!phones.length) return;
  if (side === 'A') {
    poseEditedA.value = false;
    sourceSound.value = { ipa, phones };
    cardSession.exploreWordLabel.value = label;
    cardSession.exploreIpaLabel.value = `[${ipa}]`;
    cardSession.exploreUsesSourcePose.value = true;
    await audio.auditionSource({ ipa, phones }, true, 'A', autoPlay, preRendered);
  } else {
    poseEditedB.value = false;
    contrastIpa.value = ipa;
    cardSession.exploreCompareLabelB.value = label;
    cardSession.exploreCompareIpaB.value = `[${ipa}]`;
    await audio.auditionSource({ ipa, phones }, true, 'B', autoPlay, preRendered);
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (!isActive) audio.stopPhonation();
  },
);

function sendCurrentToSynthesis(): void {
  const text = sourceSound.value
    ? `[${sourceSound.value.ipa}]`
    : activeCase.value.ipaA ?? activeCase.value.ipa;
  sendTextToSynthesis({
    text,
    autoCompile: true,
    label: activeCase.value.chip,
  });
}

function openExploreCardStudio(): void {
  cardSession.exploreMode.value = 'compare';
  cardSession.exploreComparePoseA.value = { ...poseA.value };
  cardSession.exploreComparePoseB.value = { ...poseB.value };
  cardSession.openCardStudio('explore');
}

function onComparePoseUpdate(side: ExploreSide, delta: TractDelta): void {
  if (side === 'A') {
    poseEditedA.value = true;
    poseA.value = { ...poseA.value, ...delta };
    cardSession.exploreComparePoseA.value = { ...poseA.value };
  } else {
    poseEditedB.value = true;
    poseB.value = { ...poseB.value, ...delta };
    cardSession.exploreComparePoseB.value = { ...poseB.value };
  }
  applyMorph(morphPct.value);
}

function onExplorePlayShortcut(): void {
  if (!props.active) return;
  void audio.auditionCurrent('once');
}

onMounted(() => {
  const c = activeCase.value;
  cardSession.exploreMode.value = 'compare';
  cardSession.exploreActiveCaseId.value = c.id;
  cardSession.exploreWordLabel.value = c.word;
  cardSession.exploreIpaLabel.value = c.ipaA ?? c.ipa;
  cardSession.exploreCompareLabelB.value = c.labelB;
  cardSession.exploreCompareIpaB.value = c.ipaB ?? c.ipa;
  cardSession.exploreComparePoseA.value = { ...poseA.value };
  cardSession.exploreComparePoseB.value = { ...poseB.value };
  wb.currentTractParams.value = { ...poseA.value };
  wb.currentMetrics.value = computeAnalyticalMetrics(poseA.value);
  void syncCompareStatesToStore();
  window.addEventListener('vocalcut:explore-play', onExplorePlayShortcut);
});

onBeforeUnmount(() => {
  window.removeEventListener('vocalcut:explore-play', onExplorePlayShortcut);
  audio.dispose();
});

defineExpose({
  pinSideFromExternal,
});
</script>

<template>
  <section class="panel ecs-shell" data-tour="explore-compare">
    <div class="p-head ecs-head">
      <div class="ecs-head-left">
        <CustomSelect
          :aria-label="t('explore.compare.topicSelectAria')"
          :model-value="activeCaseIndex"
          :options="topicOptions"
          size="sm"
          @update:model-value="(v) => selectExploreCase(Number(v))"
        />
        <span class="ecs-title-question muted">{{ activeCase.question }}</span>
      </div>
      <div class="ecs-head-right">
        <CustomSelect
          v-model="plotDisplayMode"
          size="sm"
          :aria-label="t('explore.compare.plotSelectAria')"
          :options="plotDisplayOptions"
        />
        <CustomSelect
          v-model="compareLayout"
          size="sm"
          :aria-label="t('explore.compare.layoutSelectAria')"
          :options="compareLayoutOptions"
        />
        <button type="button" class="btn sm" @click="openExploreCardStudio">
          <IconSvg name="card" :size="13" />
          <span>{{ t('explore.compare.genCardBtn') }}</span>
        </button>
        <button type="button" class="btn sm primary" @click="sendCurrentToSynthesis">
          <IconSvg name="send" :size="13" />
          <span>{{ t('explore.compare.sendSynthBtn') }}</span>
        </button>
      </div>
    </div>

    <div class="ecs-fill-bar">
      <div class="seg control-seg sm" role="group" :aria-label="t('explore.compare.fillSlotGroupAria')">
        <button
          type="button"
          :class="{ active: activeFillSlot === 'A' }"
          @click="emit('update:active-fill-slot', 'A')"
        >
          <span>{{ t('explore.compare.fillSlotA') }}</span>
          <span v-if="sourceSound" class="ipa ecs-slot-tag">[{{ sourceSound.ipa }}]</span>
        </button>
        <button
          type="button"
          :class="{ active: activeFillSlot === 'B' }"
          @click="emit('update:active-fill-slot', 'B')"
        >
          <span>{{ t('explore.compare.fillSlotB') }}</span>
          <span v-if="contrastIpa" class="ipa ecs-slot-tag">[{{ contrastIpa }}]</span>
        </button>
      </div>
      <span class="muted ecs-fill-hint">{{ t('explore.compare.fillHint') }}</span>
      <button
        v-if="sourceSound || contrastIpa"
        type="button"
        class="btn xs"
        @click="selectExploreCase(activeCaseIndex)"
      >
        {{ t('explore.compare.restorePresetBtn') }}
      </button>
    </div>

    <div class="ecs-stage-body">
      <div v-if="compareLayout === 'overlay'" class="ecs-overlay-wrap">
        <div class="ecs-dual-card">
          <div class="ecs-dual-head">
            <div class="seg control-seg sm">
              <button type="button" :class="{ active: overlayListenSide === 'A' }" @click="overlayListenSide = 'A'">
                {{ t('explore.compare.listenSideA', { label: sourceSound ? `[${sourceSound.ipa}]` : activeCase.labelA }) }}
              </button>
              <button type="button" :class="{ active: overlayListenSide === 'B' }" @click="overlayListenSide = 'B'">
                {{ t('explore.compare.listenSideB', { label: contrastLabel }) }}
              </button>
            </div>
            <label class="ecs-head-chk">
              <input v-model="overlayShowHead" type="checkbox">
              <span>{{ t('explore.compare.showHeadLabel') }}</span>
            </label>
          </div>
          <div class="ecs-overlay-plane">
            <div class="ecs-layer is-ghost">
              <VocalTractViewport
                :reference-sample="overlayListenSide === 'A' ? (contrastIpa ? '' : referenceSamples.b) : sourceReference"
                :params="overlayListenSide === 'A' ? poseB : poseA"
                :extras="overlayListenSide === 'A' ? extrasB : extrasA"
                :camera="overlayCamera"
                :pause-updates="!active"
                :sagittal-only="true"
                :show-head="overlayShowHead"
                :show-labels="false"
                :allow-view-toggle="false"
                :interactive="false"
                :compact="true"
                visual-variant="overlay-ghost"
              />
            </div>
            <div class="ecs-layer is-primary">
              <VocalTractViewport
                v-model:camera="overlayCamera"
                :reference-sample="overlayListenSide === 'A' ? sourceReference : (contrastIpa ? '' : referenceSamples.b)"
                :params="isMorphVisualActive ? wb.currentTractParams.value : (overlayListenSide === 'A' ? displayPoseA : displayPoseB)"
                :extras="isMorphVisualActive ? wb.currentTractExtras.value : (overlayListenSide === 'A' ? extrasA : extrasB)"
                :pause-updates="!active"
                :sagittal-only="true"
                :show-head="overlayShowHead"
                :show-labels="true"
                :allow-view-toggle="false"
                :interactive="!isMorphVisualActive"
                :highlight-organs="diffOrgans"
                visual-variant="overlay-primary"
                @update:params="(d) => onComparePoseUpdate(overlayListenSide, d)"
              />
            </div>
          </div>
        </div>
      </div>

      <div v-else class="ecs-dual-grid" :class="{ 'is-stack': compareLayout === 'stack' }">
        <div class="ecs-dual-card">
          <div class="ecs-dual-head">
            <strong>{{ sourceSound ? t('explore.compare.sideALabel', { ipa: sourceSound.ipa }) : activeCase.labelA }}</strong>
            <span class="mono muted">F1 {{ metricsA.f1_hz }} · F2 {{ metricsA.f2_hz }} Hz</span>
          </div>
          <div class="ecs-plane-fill">
            <VocalTractViewport
              :reference-sample="sourceReference"
              :params="displayPoseA"
              :extras="extrasA"
              :camera="compareLayout === 'stack' ? stackCamera : sideCamera"
              :pause-updates="!active"
              :sagittal-only="true"
              :allow-view-toggle="false"
              :interactive="true"
              :highlight-organs="diffOrgans"
              @update:params="(d) => onComparePoseUpdate('A', d)"
            />
          </div>
        </div>

        <div class="ecs-dual-card">
          <div class="ecs-dual-head">
            <strong>{{ contrastLabel }}</strong>
            <span class="mono muted">F1 {{ metricsB.f1_hz }} · F2 {{ metricsB.f2_hz }} Hz</span>
          </div>
          <div class="ecs-plane-fill">
            <VocalTractViewport
              :reference-sample="contrastIpa ? '' : referenceSamples.b"
              :params="displayPoseB"
              :extras="extrasB"
              :camera="compareLayout === 'stack' ? stackCamera : sideCamera"
              :pause-updates="!active"
              :sagittal-only="true"
              :allow-view-toggle="false"
              :interactive="true"
              :highlight-organs="diffOrgans"
              @update:params="(d) => onComparePoseUpdate('B', d)"
            />
          </div>
        </div>
      </div>

      <TransferFunctionChart
        v-if="plotDisplayMode !== 'off'"
        :metrics-a="metricsA"
        :metrics-b="metricsB"
        :metrics-morph="isMorphVisualActive ? metricsCur : null"
        :morph-pct="morphPct"
        :compare-mode="true"
        :height-px="160"
        :metric="plotDisplayMode"
      />
    </div>

    <div class="ecs-island">
      <div class="ecs-island-row">
        <button type="button" class="btn sm primary" @click="audio.auditionSide('A')">{{ t('explore.compare.playSideA') }}</button>
        <button type="button" class="btn sm primary" @click="audio.auditionSide('B')">{{ t('explore.compare.playSideB') }}</button>
        <button type="button" class="btn sm" @click="audio.auditionSequentialAb()">{{ t('explore.compare.playAbSeq') }}</button>
        <button v-if="showPhonationDemo" type="button" class="btn sm" @click="audio.auditionCreakyDemo()">{{ t('explore.compare.playCreakyDemo') }}</button>
        <span class="muted ecs-tip">{{ audio.voiceReadout.value || activeCase.tip }}</span>
      </div>
      <CompactSlider
        :label="t('explore.compare.morphSliderLabel')"
        :model-value="morphPct"
        :min="0"
        :max="100"
        :step="1"
        :decimals="0"
        unit="%"
        :default-value="0"
        @update:model-value="applyMorph"
      />
    </div>
  </section>
</template>

<style scoped>
.ecs-shell {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.ecs-head {
  height: auto;
  min-height: 44px;
  padding: 6px 12px;
  gap: 8px;
  flex-wrap: wrap;
}

.ecs-head-left,
.ecs-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ecs-head-left {
  flex: 1 1 280px;
  min-width: 0;
}

.ecs-title-question {
  font-size: 12px;
}

.ecs-fill-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
  background: color-mix(in srgb, var(--ctrl-bg) 55%, var(--panel));
  flex: none;
}

.ecs-slot-tag {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
}

.ecs-fill-hint {
  font-size: 11px;
  flex: 1 1 160px;
  min-width: 0;
}

.ecs-stage-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px;
  overflow-y: auto;
}

.ecs-overlay-wrap {
  flex: 1;
  min-height: 280px;
  display: flex;
}

.ecs-dual-grid {
  flex: 1;
  min-height: 280px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.ecs-dual-grid.is-stack {
  grid-template-columns: 1fr;
  grid-template-rows: repeat(2, minmax(180px, 1fr));
}

.ecs-dual-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: var(--panel);
  overflow: hidden;
}

.ecs-dual-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 65%, transparent);
  font-size: 12px;
}

.ecs-dual-head :deep(button) {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ecs-head-chk {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}

.ecs-overlay-plane,
.ecs-plane-fill {
  position: relative;
  flex: 1;
  min-height: 0;
}

.ecs-layer {
  position: absolute;
  inset: 0;
  display: flex;
}

.ecs-layer.is-ghost {
  pointer-events: none;
}

.ecs-island {
  padding: 8px 12px 10px;
  border-top: var(--border-w) solid var(--panel-border);
  background: var(--ctrl-bg);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ecs-island-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ecs-tip {
  font-size: 12px;
}
</style>

<script setup lang="ts">
import { computed } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

export interface ArrangerSendTrackProgress {
  id: string;
  name: string;
  kind: 'vocal' | 'instrument';
  status: 'pending' | 'active' | 'done';
  percent: number;
  note?: string;
}

export interface ArrangerSendProgressState {
  title: string;
  percent: number;
  detail: string;
  tracks: ArrangerSendTrackProgress[];
  cancellable: boolean;
}

const props = defineProps<{
  progress: ArrangerSendProgressState | null;
}>();

const emit = defineEmits<{
  cancel: [];
}>();

const { t } = useI18n();

const clampedPercent = computed(() => {
  const raw = props.progress?.percent ?? 0;
  return Math.max(0, Math.min(100, Math.round(raw)));
});

const doneCount = computed(() =>
  props.progress ? props.progress.tracks.filter((tr) => tr.status === 'done').length : 0,
);
</script>

<template>
  <Teleport to="body">
    <div
      v-if="progress"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      :aria-label="progress.title"
    >
      <div class="export-modal-card arranger-send-progress-card">
        <div class="send-prog-head">
          <div class="send-prog-title-row">
            <span class="send-prog-icon" aria-hidden="true">
              <IconSvg name="send" :size="15" />
            </span>
            <strong class="send-prog-title">{{ progress.title }}</strong>
          </div>
          <span class="send-prog-pct mono">{{ clampedPercent }}%</span>
        </div>

        <div
          class="send-prog-bar"
          role="progressbar"
          :aria-valuenow="clampedPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="progress.title"
        >
          <div class="send-prog-fill" :style="{ width: clampedPercent + '%' }" />
        </div>

        <p class="send-prog-detail" role="status" aria-live="polite">{{ progress.detail }}</p>

        <div v-if="progress.tracks.length > 1" class="send-prog-tracks">
          <div class="send-prog-tracks-meta">
            <span>{{ t('studio.arranger.sendProg.tracksHeader') }}</span>
            <span class="mono">{{ doneCount }} / {{ progress.tracks.length }}</span>
          </div>
          <ul class="send-prog-list">
            <li
              v-for="track in progress.tracks"
              :key="track.id"
              class="send-prog-item"
              :class="`is-${track.status}`"
            >
              <span class="send-prog-item-icon" aria-hidden="true">
                <IconSvg
                  :name="track.status === 'done' ? 'check' : track.kind === 'vocal' ? 'waveform' : 'music'"
                  :size="12"
                />
              </span>
              <span class="send-prog-item-name" :title="track.name">{{ track.name }}</span>
              <span v-if="track.note" class="send-prog-item-note">{{ track.note }}</span>
              <span class="send-prog-item-pct mono">
                {{
                  track.status === 'done'
                    ? '100%'
                    : track.status === 'active'
                      ? `${Math.max(0, Math.min(100, Math.round(track.percent)))}%`
                      : t('studio.arranger.sendProg.waiting')
                }}
              </span>
            </li>
          </ul>
        </div>

        <div class="send-prog-foot">
          <span class="send-prog-hint">{{ t('studio.arranger.sendProg.hint') }}</span>
          <button
            v-if="progress.cancellable"
            type="button"
            class="btn sm"
            @click="emit('cancel')"
          >
            <IconSvg name="close" :size="12" />
            <span>{{ t('studio.arranger.sendProg.cancel') }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.arranger-send-progress-card {
  width: min(470px, calc(100vw - 32px));
  display: grid;
  gap: 12px;
  padding: 18px 20px;
}

.send-prog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.send-prog-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.send-prog-icon {
  width: 26px;
  height: 26px;
  border-radius: var(--r-ctrl);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--on-accent);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--violet) 88%, var(--accent)),
    var(--violet)
  );
}

.send-prog-title {
  font-size: 1.04rem;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.send-prog-pct {
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--accent);
  flex-shrink: 0;
}

.send-prog-bar {
  width: 100%;
  height: 8px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--sidebar) 78%, var(--border));
  border: var(--border-w) solid color-mix(in srgb, var(--border) 62%, transparent);
  overflow: hidden;
}

.send-prog-fill {
  height: 100%;
  border-radius: var(--r-pill);
  background: linear-gradient(90deg, var(--violet), var(--accent));
  transition: width var(--dur-fast) var(--ease-out-expo);
}

.send-prog-detail {
  margin: 0;
  font-size: 0.916667rem;
  color: var(--text);
  line-height: 1.45;
  min-height: 1.45em;
  word-break: break-word;
}

.send-prog-tracks {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--sidebar) 56%, var(--panel));
  border: var(--border-w) solid color-mix(in srgb, var(--border) 70%, transparent);
}

.send-prog-tracks-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.833333rem;
  color: var(--muted);
}

.send-prog-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 5px;
  max-height: 196px;
  overflow-y: auto;
}

.send-prog-item {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.875rem;
  color: var(--muted);
  padding: 4px 6px;
  border-radius: var(--r-ctrl);
  transition: background var(--dur-fast) var(--ease-out-expo), color var(--dur-fast) var(--ease-out-expo);
}

.send-prog-item.is-active {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.send-prog-item.is-done {
  color: var(--text);
}

.send-prog-item-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  flex-shrink: 0;
  color: var(--muted);
}

.send-prog-item.is-active .send-prog-item-icon {
  color: var(--accent);
}

.send-prog-item.is-done .send-prog-item-icon {
  color: var(--success);
}

.send-prog-item-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.send-prog-item-note {
  font-size: 0.8rem;
  color: var(--muted);
  flex-shrink: 0;
}

.send-prog-item-pct {
  font-size: 0.833333rem;
  flex-shrink: 0;
  color: var(--muted);
}

.send-prog-item.is-active .send-prog-item-pct {
  color: var(--accent);
  font-weight: 600;
}

.send-prog-item.is-done .send-prog-item-pct {
  color: var(--success);
}

.send-prog-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 4px;
  border-top: var(--border-w) solid color-mix(in srgb, var(--border) 60%, transparent);
}

.send-prog-hint {
  font-size: 0.833333rem;
  color: var(--muted);
}
</style>

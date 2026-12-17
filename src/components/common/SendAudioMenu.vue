<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { t } from '@/i18n';
import { getCurrentPageScale } from '@/styles/skin-registry';
import IconSvg from './IconSvg.vue';

export interface SendAudioMenuItem {
  id: string;
  label: string;
  icon?: string;
  disabled?: boolean;
  title?: string;
  dividerBefore?: boolean;
  badge?: string;
}

const props = withDefaults(defineProps<{
  items: readonly SendAudioMenuItem[];
  label?: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  size?: 'md' | 'sm' | 'xs';
  fullWidth?: boolean;
  align?: 'left' | 'right';
  title?: string;
}>(), {
  busy: false,
  disabled: false,
  size: 'sm',
  fullWidth: false,
  align: 'right',
});

const emit = defineEmits<{
  select: [id: string];
}>();

const open = ref(false);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

const displayLabel = computed(() => (props.busy && props.busyLabel ? props.busyLabel : (props.label ?? t('sendAudio.label'))));
const resolvedTitle = computed(() => props.title ?? t('sendAudio.title'));
const iconSize = computed(() => (props.size === 'xs' ? 12 : 13));

function updatePosition() {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const scale = Math.max(0.5, getCurrentPageScale());
  const vw = window.innerWidth / scale;
  const vh = window.innerHeight / scale;
  const menuW = menuRef.value?.offsetWidth || 228;
  const menuH = menuRef.value?.offsetHeight || Math.min(360, props.items.length * 34 + 16);
  const gap = 6;
  const margin = 8;

  const preferredLeft = props.align === 'left' ? rect.left / scale : rect.right / scale - menuW;
  const left = Math.max(margin, Math.min(vw - menuW - margin, preferredLeft));
  const spaceBelow = vh - rect.bottom / scale - margin;
  const spaceAbove = rect.top / scale - margin;
  const openUp = spaceBelow < menuH + gap && spaceAbove > spaceBelow;
  const top = openUp
    ? Math.max(margin, rect.top / scale - menuH - gap)
    : Math.min(vh - menuH - margin, rect.bottom / scale + gap);

  menuStyle.value = {
    position: 'fixed',
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    minWidth: `${Math.max(212, Math.round(rect.width / scale))}px`,
  };
}

function closeMenu() {
  if (!open.value) return;
  open.value = false;
  detachListeners();
}

function onPointerDownOutside(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) return;
  closeMenu();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeMenu();
    triggerRef.value?.focus();
  }
}

function onViewportChange() {
  if (open.value) updatePosition();
}

function attachListeners() {
  window.addEventListener('pointerdown', onPointerDownOutside, true);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
}

function detachListeners() {
  window.removeEventListener('pointerdown', onPointerDownOutside, true);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
}

async function toggleMenu() {
  if (props.disabled) return;
  if (open.value) {
    closeMenu();
    return;
  }
  open.value = true;
  attachListeners();
  updatePosition();
  await nextTick();
  updatePosition();
}

function choose(item: SendAudioMenuItem) {
  if (item.disabled) return;
  closeMenu();
  emit('select', item.id);
}

onBeforeUnmount(() => {
  detachListeners();
});
</script>

<template>
  <span class="send-audio-wrap" :class="{ 'is-full': fullWidth }">
    <button
      ref="triggerRef"
      type="button"
      class="btn send-audio-trigger"
      :class="[size !== 'md' ? size : '', { 'is-open': open, 'is-full': fullWidth }]"
      :disabled="disabled"
      :title="resolvedTitle"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="toggleMenu"
    >
      <IconSvg name="send" :size="iconSize" />
      <span class="send-audio-label">{{ displayLabel }}</span>
      <IconSvg name="chevron-down" :size="11" class="send-audio-caret" :class="{ rotated: open }" />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="menuRef"
        class="send-audio-popover panel"
        :style="menuStyle"
        role="menu"
        :aria-label="t('sendAudio.menuAria')"
      >
        <template v-for="item in items" :key="item.id">
          <div v-if="item.dividerBefore" class="send-audio-divider" role="separator" />
          <button
            type="button"
            class="send-audio-item"
            role="menuitem"
            :disabled="item.disabled"
            :title="item.title"
            @click="choose(item)"
          >
            <IconSvg :name="item.icon || 'send'" :size="13" />
            <span class="send-audio-item-text">{{ item.label }}</span>
            <span v-if="item.badge" class="send-audio-badge">{{ item.badge }}</span>
          </button>
        </template>
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
.send-audio-wrap {
  display: inline-flex;
  position: relative;
}

.send-audio-wrap.is-full {
  display: flex;
  width: 100%;
}

.send-audio-trigger {
  gap: 5px;
  font-weight: 600;
  color: var(--on-accent);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--violet) 90%, var(--panel)),
    var(--violet)
  );
  border-color: color-mix(in srgb, var(--violet) 78%, var(--panel));
  box-shadow:
    0 3px 10px -2px color-mix(in srgb, var(--violet) 42%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--on-accent) 26%, transparent);
  transition:
    filter var(--dur-fast) var(--ease-out-expo),
    box-shadow var(--dur-fast) var(--ease-out-expo),
    transform var(--dur-fast) var(--ease-out-expo);
}

.send-audio-trigger.is-full {
  width: 100%;
  justify-content: center;
}

.send-audio-trigger:hover:not(:disabled),
.send-audio-trigger.is-open:not(:disabled) {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--violet) 82%, var(--panel)),
    var(--violet)
  );
  border-color: color-mix(in srgb, var(--violet) 88%, var(--on-accent));
  color: var(--on-accent);
  filter: brightness(1.06);
  box-shadow:
    0 5px 14px -2px color-mix(in srgb, var(--violet) 52%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--on-accent) 32%, transparent);
}

.send-audio-label {
  white-space: nowrap;
}

.send-audio-caret {
  opacity: 0.88;
  transition: transform var(--dur-fast) var(--ease-out-expo);
}

.send-audio-caret.rotated {
  transform: rotate(180deg);
}

.send-audio-popover {
  z-index: var(--z-modal);
  zoom: var(--page-scale);
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px;
  max-height: min(420px, calc(100vh / var(--page-scale) - 24px));
  overflow-y: auto;
  background: var(--popover-bg);
  border: var(--border-w) solid color-mix(in srgb, var(--violet) 26%, var(--panel-border));
  border-radius: var(--r-panel);
  box-shadow: var(--popover-shadow);
  backdrop-filter: var(--glass-backdrop);
  -webkit-backdrop-filter: var(--glass-backdrop);
}

.send-audio-divider {
  height: 1px;
  margin: 3px 6px;
  background: var(--line);
}

.send-audio-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 5px 9px;
  border: 0;
  border-radius: var(--r-ctrl);
  background: transparent;
  color: var(--text);
  font-family: var(--font-ui);
  font-size: var(--control-font-size-sm);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease-out-expo),
    color var(--dur-fast) var(--ease-out-expo);
}

.send-audio-item:hover:not(:disabled) {
  background: color-mix(in srgb, var(--violet) 14%, transparent);
  color: var(--violet);
}

.send-audio-item:disabled {
  opacity: 0.44;
  cursor: not-allowed;
}

.send-audio-item-text {
  flex: 1;
}

.send-audio-badge {
  font-size: var(--fs-micro);
  font-weight: 600;
  padding: 1px 5px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--violet) 14%, transparent);
  color: var(--violet);
}
</style>

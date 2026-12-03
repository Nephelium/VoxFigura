<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { getCurrentPageScale } from '@/styles/skin-registry';

export interface StageContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  active?: boolean;
  dividerBefore?: boolean;
}

const props = defineProps<{
  open: boolean;
  x: number;
  y: number;
  items: readonly StageContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [id: string];
  close: [];
}>();

const menuRef = ref<HTMLDivElement | null>(null);
const menuStyle = ref<Record<string, string>>({});
const focusedIdx = ref(-1);

function positionMenu(): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = getCurrentPageScale();
  const el = menuRef.value;
  const measuredW = el ? Math.max(176, el.getBoundingClientRect().width) : Math.round(196 * scale);
  const measuredH = el ? Math.max(40, el.getBoundingClientRect().height) : Math.round((props.items.length * 28 + 16) * scale);
  const left = Math.max(8, Math.min(vw - measuredW - 8, props.x));
  const top = Math.max(8, Math.min(vh - measuredH - 8, props.y));
  menuStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    fontSize: `${Math.max(10, Math.round(11.5 * scale * 10) / 10)}px`,
  };
}

function focusItem(index: number): void {
  const buttons = menuRef.value?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)');
  if (!buttons?.length) return;
  const clamped = ((index % buttons.length) + buttons.length) % buttons.length;
  focusedIdx.value = clamped;
  buttons[clamped]?.focus();
}

function onMenuKeyDown(e: KeyboardEvent): void {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    emit('close');
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    e.stopPropagation();
    focusItem(focusedIdx.value + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    e.stopPropagation();
    focusItem(focusedIdx.value < 0 ? -1 : focusedIdx.value - 1);
  }
}

watch(
  () => [props.open, props.x, props.y, props.items.length],
  ([isOpen]) => {
    focusedIdx.value = -1;
    if (!isOpen) return;
    positionMenu();
    void nextTick(() => {
      positionMenu();
      menuRef.value?.focus({ preventScroll: true });
    });
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  focusedIdx.value = -1;
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && items.length"
      ref="menuRef"
      tabindex="-1"
      class="vc-sel-menu ss-clip-ctx-menu"
      role="menu"
      :style="menuStyle"
      @keydown="onMenuKeyDown"
    >
      <template v-for="item in items" :key="item.id">
        <div v-if="item.dividerBefore" class="ss-ctx-divider" role="separator" />
        <button
          type="button"
          class="vc-sel-opt"
          :class="{ 'ss-ctx-danger': item.danger, active: item.active }"
          role="menuitem"
          :disabled="item.disabled"
          @click="emit('select', item.id)"
        >
          <span>{{ item.label }}</span>
          <span v-if="item.shortcut" class="mono muted">{{ item.shortcut }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.ss-clip-ctx-menu {
  position: fixed;
  z-index: var(--z-modal);
  min-width: 184px;
  outline: none;
}
.ss-ctx-danger {
  color: var(--danger);
}
.ss-ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}
</style>

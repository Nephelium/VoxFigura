<script setup lang="ts">
import IconSvg from './IconSvg.vue';

defineProps<{ item: string; skin?: string; toolbar?: boolean; themeTint?: boolean }>();
const smallActions = new Set([
  'dock-toggle', 'history-undo', 'history-redo', 'quick-appearance', 'fullscreen', 'settings',
  'help', 'card-studio', 'ai-assistant', 'user-guide', 'technical-report', 'about', 'sun', 'moon',
  'workspace-background', 'acknowledgments', 'phonetics-group', 'experiment-group', 'production-group',
  'recent-tools', 'getting-started', 'model-matrix', 'check-updates',
]);
</script>

<template>
  <span
    class="nav-art"
    :class="{ 'nav-art--action': smallActions.has(item), 'nav-art--toolbar': toolbar, 'nav-art--theme': themeTint }"
    :data-preview="skin"
    aria-hidden="true"
  >
    <IconSvg :name="item" :art-key="item" />
  </span>
</template>

<style scoped>
.nav-art {
  --glyph-ink: color-mix(in srgb, var(--toolbar-art-outline, var(--text)) 62%, var(--toolbar-art-detail, var(--accent)));
  --glyph-tone: var(--toolbar-art-detail, var(--accent));
  display: inline-flex;
  width: 24px;
  height: 24px;
  flex: none;
  vertical-align: middle;
}
.nav-art--action {
  width: 18px;
  height: 18px;
}
.nav-art--theme {
  --glyph-ink: color-mix(in oklab, var(--toolbar-art-detail, var(--accent)) 70%, var(--text));
}
</style>

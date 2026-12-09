import { defineAsyncComponent, defineComponent, h, ref, type AsyncComponentLoader, type Component } from 'vue';
import {
  canAutoReloadForStaleChunk,
  isChunkAutoReloadAllowed,
  isChunkLoadError,
  reloadForLatestAppVersion,
  staleChunkDetected,
} from '@/utils/chunk-recovery';

export interface ResilientAsyncOptions {
  label: string;
  compact?: boolean;
  modal?: boolean;
  modalStateKey?: string;
  resumeWorkspace?: string;
  isVisible?: () => boolean;
  onClose?: () => void;
  delay?: number;
  timeout?: number;
}

const modalFallbackRegistry = new Map<string, { isVisible: () => boolean; onClose?: () => void }>();
let registeredFallbackComponent: Component | null = null;

export function registerAsyncFallbackComponent(component: Component): void {
  registeredFallbackComponent = component;
}

export function bindModalFallbackState(key: string, isVisible: () => boolean, onClose?: () => void): void {
  modalFallbackRegistry.set(key, { isVisible, onClose });
}

function renderFallbackNode(props: {
  mode: 'loading' | 'error';
  label: string;
  compact: boolean;
  modal: boolean;
  autoReloading?: boolean;
  resumeWorkspace?: string;
  onClose?: () => void;
}) {
  if (registeredFallbackComponent) {
    return h(registeredFallbackComponent, props);
  }
  if (props.mode === 'loading') {
    return props.compact ? null : h('div', { role: 'status' }, `正在加载「${props.label}」…`);
  }
  return h(
    'button',
    {
      type: 'button',
      class: 'btn sm primary',
      onClick: () => reloadForLatestAppVersion({ resumeWorkspace: props.resumeWorkspace }),
    },
    '刷新加载最新版',
  );
}

export function defineResilientAsyncComponent<T extends Component = Component>(
  loader: AsyncComponentLoader<T>,
  options: ResilientAsyncOptions,
): Component {
  const autoReloading = ref(false);
  const checkVisible = (): boolean => {
    if (options.isVisible) return options.isVisible();
    if (options.modalStateKey) {
      const bound = modalFallbackRegistry.get(options.modalStateKey);
      return bound ? bound.isVisible() : false;
    }
    return true;
  };
  const closeModal = (): void => {
    if (options.onClose) {
      options.onClose();
      return;
    }
    if (options.modalStateKey) {
      modalFallbackRegistry.get(options.modalStateKey)?.onClose?.();
    }
  };

  const LoadingState = defineComponent({
    name: 'ResilientAsyncLoading',
    setup() {
      return () => {
        if (!checkVisible()) return null;
        return renderFallbackNode({
          mode: 'loading',
          label: options.label,
          compact: options.compact ?? false,
          modal: options.modal ?? false,
          onClose: options.onClose || options.modalStateKey ? closeModal : undefined,
        });
      };
    },
  });

  const ErrorState = defineComponent({
    name: 'ResilientAsyncError',
    setup() {
      return () => {
        if (!checkVisible()) return null;
        return renderFallbackNode({
          mode: 'error',
          label: options.label,
          compact: options.compact ?? false,
          modal: options.modal ?? false,
          autoReloading: autoReloading.value,
          resumeWorkspace: options.resumeWorkspace,
          onClose: options.onClose || options.modalStateKey ? closeModal : undefined,
        });
      };
    },
  });

  return defineAsyncComponent({
    loader,
    delay: options.delay ?? 220,
    timeout: options.timeout ?? 25_000,
    loadingComponent: LoadingState,
    errorComponent: ErrorState,
    onError(error, retry, fail, attempts) {
      const chunkError = isChunkLoadError(error) || staleChunkDetected.value;
      if (chunkError) {
        staleChunkDetected.value = true;
        const visibleNow = checkVisible();
        if (visibleNow && isChunkAutoReloadAllowed() && canAutoReloadForStaleChunk()) {
          autoReloading.value = true;
          reloadForLatestAppVersion({
            resumeWorkspace: options.resumeWorkspace,
            markAutoReload: true,
          });
        }
        fail();
        return;
      }
      if (attempts <= 1 && typeof window !== 'undefined') {
        window.setTimeout(() => retry(), 500);
        return;
      }
      fail();
    },
  });
}

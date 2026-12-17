import type { EngineStatus } from '@/stores/workbench';
import { t } from '@/i18n';

export interface EngineStatusPresentation {
  tone: 'ok' | 'checking' | 'warn';
  label: string;
}

export function describeEngineStatus(status: EngineStatus): EngineStatusPresentation {
  if (status === 'python-vtl') {
    return { tone: 'ok', label: t('engine.status.pythonReady') };
  }
  if (status === 'wasm-vtl') {
    return { tone: 'ok', label: t('engine.status.wasmReady') };
  }
  if (status === 'checking') {
    return { tone: 'checking', label: t('engine.status.checking') };
  }
  return { tone: 'warn', label: t('engine.status.offline') };
}

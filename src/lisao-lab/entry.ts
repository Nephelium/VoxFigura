/**
 * Browser bundle entry point for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Mounts `window.VoxFiguraLisaoLab` and emits `voxfigura:lisao-lab-ready` so
 * `website/lisao/lisao.js` can seamlessly switch between Mode 1 (`《离骚》822 音`)
 * and Mode 2 (`自定义合成`), feed synthesized custom items directly onto the
 * 1920x1080 Figure-2 stage player, and download per-item WAV recordings.
 */

import {
  CustomBatchSynthEngine,
  computeCpuWorkerPlan,
} from './batch-synth-engine';
import {
  LexiconHub,
  parseCustomSentence,
} from './lexicon-hub';
import {
  LisaoLabController,
  type CustomPlaylistItem,
  type LabRuntimeStatus,
  type LisaoLabHostApi,
  type LisaoPageMode,
} from './lab-ui';
import {
  buildCustomSpeechPlan,
  type LabVoiceId,
} from './speech-plan';
import { resolveAppAssetsBase } from './lab-assets';
import type { LisaoLabLang } from './lab-i18n';

export interface VoxFiguraLisaoLabApi {
  readonly version: string;
  mount(hostApi?: LisaoLabHostApi): void;
  unmount(): void;
  openCustomPanel(): void;
  closeCustomPanel(): void;
  toggleCustomPanel(): void;
  isPanelOpen(): boolean;
  setMode(mode: LisaoPageMode): void;
  setVoice(voice: LabVoiceId): void;
  setLang(lang: string): void;
  getLang(): LisaoLabLang;
  getPlaylist(): readonly CustomPlaylistItem[];
  downloadItemWav(idOrIndex: string | number): boolean;
  pauseBatch(): void;
  resumeBatch(): void;
  cancelBatch(): void;
  getStatus(): LabRuntimeStatus;
  readonly modules: {
    readonly LexiconHub: typeof LexiconHub;
    readonly CustomBatchSynthEngine: typeof CustomBatchSynthEngine;
    readonly computeCpuWorkerPlan: typeof computeCpuWorkerPlan;
    readonly buildCustomSpeechPlan: typeof buildCustomSpeechPlan;
    readonly parseCustomSentence: typeof parseCustomSentence;
  };
}

declare global {
  interface Window {
    VoxFiguraLisaoLab?: VoxFiguraLisaoLabApi;
    __LISAO_APP_BASE__?: string;
  }
}

let controller: LisaoLabController | null = null;

function ensureController(appBase?: string): LisaoLabController {
  if (!controller) {
    controller = new LisaoLabController(resolveAppAssetsBase(appBase));
  }
  return controller;
}

export const VoxFiguraLisaoLab: VoxFiguraLisaoLabApi = {
  version: '1.0.0',

  mount(hostApi: LisaoLabHostApi = {}): void {
    const ctrl = ensureController(hostApi.appBase);
    ctrl.mount(hostApi);
  },

  unmount(): void {
    if (!controller) return;
    controller.unmount();
    controller = null;
  },

  openCustomPanel(): void {
    const ctrl = ensureController();
    ctrl.openCustomPanel();
  },

  closeCustomPanel(): void {
    controller?.closeCustomPanel();
  },

  toggleCustomPanel(): void {
    const ctrl = ensureController();
    ctrl.toggleCustomPanel();
  },

  isPanelOpen(): boolean {
    return controller?.isPanelOpen() ?? false;
  },

  setMode(mode: LisaoPageMode): void {
    ensureController().setMode(mode);
  },

  setVoice(voice: LabVoiceId): void {
    ensureController().setVoice(voice);
  },

  setLang(lang: string): void {
    ensureController().setLang(lang);
  },

  getLang(): LisaoLabLang {
    return controller?.getLang() ?? 'zh-CN';
  },

  getPlaylist(): readonly CustomPlaylistItem[] {
    return controller?.getPlaylist() ?? [];
  },

  downloadItemWav(idOrIndex: string | number): boolean {
    return controller?.downloadItemWav(idOrIndex) ?? false;
  },

  pauseBatch(): void {
    controller?.pauseBatch();
  },

  resumeBatch(): void {
    controller?.resumeBatch();
  },

  cancelBatch(): void {
    controller?.cancelBatch();
  },

  getStatus(): LabRuntimeStatus {
    return (
      controller?.getStatus() ?? {
        mode: 'preset',
        panelOpen: false,
        batchPhase: 'idle',
        readyCount: 0,
        selectedCount: 0,
        mcpdictLoaded: false,
      }
    );
  },

  modules: {
    LexiconHub,
    CustomBatchSynthEngine,
    computeCpuWorkerPlan,
    buildCustomSpeechPlan,
    parseCustomSentence,
  },
};

if (typeof window !== 'undefined') {
  window.VoxFiguraLisaoLab = VoxFiguraLisaoLab;
  try {
    window.dispatchEvent(new CustomEvent('voxfigura:lisao-lab-ready', { detail: VoxFiguraLisaoLab }));
  } catch {
    // Ignore CustomEvent failures in constrained environments.
  }
}

export type { CustomPlaylistItem, LabRuntimeStatus, LisaoLabHostApi, LisaoPageMode, LisaoLabLang };
export { LisaoLabController };

/**
 * Custom-Text Multi-Dialect Lab Studio Overlay & Mini-Pill Controller
 * for `/voxfigura/lisao/`.
 *
 * Matches the midnight-indigo (`#101a33`), warm cream (`#f4ead8`), vermilion
 * (`#e5482b`), gold (`#f0b872`), and cyan (`#7dd3c7`) editorial palette of
 * `website/lisao/lisao.css`, hides completely in Pure Recording Mode, and uses
 * zero UI Emoji (crisp geometric SVG icons only).
 */

import {
  CustomBatchSynthEngine,
  computeCpuWorkerPlan,
  type BatchPhase,
  type BatchProgress,
  type CustomSynthesizedGeom,
  type SynthesizedCustomItem,
} from './batch-synth-engine';
import {
  LexiconHub,
  extractChaoDigits,
  normalizeModernRetroflexR,
  parseCustomSentence,
  type CustomVarietyMatch,
  type LocalMcpDictState,
  type ParsedCustomSentence,
  type ScreenedSyllableCandidate,
  type ScreenedSyllableReading,
  type ScreeningSummary,
} from './lexicon-hub';
import { resolveAppAssetsBase } from './lab-assets';
import {
  getActiveLabLang,
  labT,
  localizeLabFootnote,
  localizeLabPartition,
  localizeLabProvince,
  setActiveLabLang,
  type LisaoLabLang,
} from './lab-i18n';
import type { LabVoiceId } from './speech-plan';
import type { OpenLocalMcpDictProgress } from './sqlite3-fts5-reader';

export type LisaoPageMode = 'preset' | 'custom';

/** Playlist item shape directly compatible with `website/lisao/lisao.js` stage & catalog. */
export interface CustomPlaylistItem {
  readonly index: number;
  readonly id: string;
  readonly kind: 'historical' | 'dialect';
  readonly source: 'builtin' | 'mcpdict';
  readonly title: string;
  readonly seal: string;
  readonly subtitle: string;
  readonly category: string;
  readonly partition: string;
  readonly subPartition: string;
  readonly province: string;
  readonly regionTag: string;
  readonly isIsland: boolean;
  readonly isNaturalIntonation: boolean;
  readonly toneNote: string;
  readonly footnoteText: string;
  readonly wordCount: number;
  readonly previewIpa: string;
  readonly voice: LabVoiceId;
  readonly geom: CustomSynthesizedGeom;
  readonly audioUrl: string;
  readonly wavBuffer: ArrayBuffer;
  readonly durationSec: number;
  readonly planMode: 'neural' | 'qta-fallback';
  readonly sentenceText: string;
  readonly timingLabel?: string;
}

export interface LisaoLabHostApi {
  readonly appBase?: string;
  readonly container?: HTMLElement | null;
  readonly initialVoice?: LabVoiceId;
  readonly lang?: string;
  readonly setMode?: (mode: LisaoPageMode) => void;
  readonly onCustomPlaylistUpdated?: (
    items: readonly CustomPlaylistItem[],
    activeIdx: number,
    autoplay: boolean,
  ) => void;
  readonly onPanelVisibilityChange?: (open: boolean) => void;
  readonly getActiveCustomIndex?: () => number;
}

export interface LabRuntimeStatus {
  readonly mode: LisaoPageMode;
  readonly panelOpen: boolean;
  readonly batchPhase: BatchPhase;
  readonly readyCount: number;
  readonly selectedCount: number;
  readonly mcpdictLoaded: boolean;
}

type FlexibleCandidate = ScreenedSyllableCandidate & {
  readonly displayIpa?: string;
  readonly synthIpa?: string;
};

type ItemSynthState = 'pending' | 'running' | 'ready' | 'stale' | 'error';

const PRESET_POEMS = [
  '床前明月光，疑是地上霜',
  '春眠不觉晓，处处闻啼鸟',
  '明月松间照，清泉石上流',
  '路漫漫其修远兮，吾将上下而求索',
] as const;

const EQUAL_MS_CHOICES = [240, 270, 300, 340, 380, 420] as const;
const INTER_CHAR_GAP_CHOICES = [0, 60, 100, 120, 180, 240] as const;

const CURATED_DIALECT_TIERS: readonly RegExp[] = [
  /普通话|北京/u,
  /香港|广州|粤语/u,
  /上海|苏州/u,
  /台湾闽南|厦门|泉州|漳州|潮州/u,
  /梅县|梅州|梅惠客家|客家/u,
  /成都|重庆|武汉/u,
  /南京|扬州|合肥/u,
  /太原|晋语/u,
  /长沙|湘语/u,
  /南昌|赣语/u,
  /西安|郑州|济南/u,
  /福州|温州|宁波/u,
];

const MANDARIN_PARTITIONS = new Set([
  '北京官话', '东北官话', '冀鲁官话', '胶辽官话', '中原官话',
  '兰银官话', '江淮官话', '西南官话', '官话', '官话方言岛',
]);

const LIST_PAGE_SIZE = 180;
const STYLE_ELEMENT_ID = 'voxfigura-lisao-lab-styles';

const LAB_STYLES = `
/* VoxFigura Lisao Custom-Text Multi-Dialect Lab Overlay */
.viewport-shell.is-recording-mode .lisao-lab-backdrop,
.viewport-shell.is-recording-mode .lisao-lab-overlay,
.viewport-shell.is-recording-mode .lisao-lab-mini-pill,
.viewport-shell.is-recording-mode .lisao-lab-popover,
body.is-recording-mode .lisao-lab-backdrop,
body.is-recording-mode .lisao-lab-overlay,
body.is-recording-mode .lisao-lab-mini-pill,
body.is-recording-mode .lisao-lab-popover {
  opacity: 0 !important;
  pointer-events: none !important;
  visibility: hidden !important;
}

.lisao-lab-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(6, 11, 24, 0.72);
  backdrop-filter: blur(8px);
  opacity: 0;
  pointer-events: none;
  z-index: 80;
  transition: opacity 0.22s ease;
}
.lisao-lab-backdrop.is-open {
  opacity: 1;
  pointer-events: auto;
}

.lisao-lab-overlay {
  position: fixed;
  top: 50%;
  left: 50%;
  width: min(1160px, 96vw);
  height: min(92vh, 930px);
  transform: translate(-50%, -48%) scale(0.985);
  opacity: 0;
  pointer-events: none;
  z-index: 85;
  display: flex;
  flex-direction: column;
  border-radius: 18px;
  background: linear-gradient(180deg, rgba(16, 26, 51, 0.985) 0%, rgba(11, 18, 36, 0.99) 100%);
  border: 1px solid rgba(244, 234, 216, 0.20);
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.66), inset 0 1px 0 rgba(244, 234, 216, 0.08);
  color: var(--cream, #f4ead8);
  font-family: var(--font-sans, 'Noto Sans SC', sans-serif);
  overflow: hidden;
  transition: opacity 0.22s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  user-select: none;
}
.lisao-lab-overlay.is-open {
  opacity: 1;
  pointer-events: auto;
  transform: translate(-50%, -50%) scale(1);
}

.lisao-lab-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 18px 11px;
  border-bottom: 1px solid rgba(244, 234, 216, 0.13);
  background: rgba(9, 15, 32, 0.62);
  flex-shrink: 0;
}
.lisao-lab-title-group {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
  flex-wrap: wrap;
}
.lisao-lab-title {
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-size: 20px;
  font-weight: 900;
  letter-spacing: 0.03em;
  color: var(--cream, #f4ead8);
}
.lisao-lab-subtitle {
  font-size: 12px;
  color: rgba(244, 234, 216, 0.64);
}
.lisao-lab-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.lisao-lab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid rgba(244, 234, 216, 0.18);
  background: rgba(244, 234, 216, 0.07);
  color: var(--cream, #f4ead8);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}
.lisao-lab-btn:hover:not(:disabled) {
  background: rgba(244, 234, 216, 0.15);
  border-color: rgba(244, 234, 216, 0.34);
}
.lisao-lab-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.lisao-lab-btn.is-primary {
  background: var(--accent, #e5482b);
  border-color: rgba(255, 130, 102, 0.68);
  color: #ffffff;
}
.lisao-lab-btn.is-primary:hover:not(:disabled) {
  background: #f05739;
}
.lisao-lab-btn.is-gold {
  background: rgba(240, 184, 114, 0.18);
  border-color: rgba(240, 184, 114, 0.58);
  color: var(--gold, #f0b872);
}
.lisao-lab-btn.is-gold:hover:not(:disabled) {
  background: rgba(240, 184, 114, 0.28);
}
.lisao-lab-btn.is-cyan {
  background: rgba(125, 211, 199, 0.16);
  border-color: rgba(125, 211, 199, 0.56);
  color: var(--cyan, #7dd3c7);
}
.lisao-lab-btn.is-cyan:hover:not(:disabled) {
  background: rgba(125, 211, 199, 0.26);
}
.lisao-lab-btn.is-danger {
  background: rgba(229, 72, 43, 0.16);
  border-color: rgba(229, 72, 43, 0.52);
  color: #ff8e78;
}
.lisao-lab-btn.is-sm {
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  font-size: 11.5px;
}
.lisao-lab-btn.is-icon {
  width: 32px;
  padding: 0;
}

.lisao-lab-top-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 18px 10px;
  border-bottom: 1px solid rgba(244, 234, 216, 0.11);
  background: rgba(10, 17, 36, 0.54);
  flex-shrink: 0;
}

/* Row 1: Sentence Input + Poem Presets */
.lisao-lab-row1 {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.lisao-lab-input-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.lisao-lab-text-wrap {
  flex: 1;
  position: relative;
  display: flex;
  align-items: center;
}
.lisao-lab-text-input {
  width: 100%;
  height: 38px;
  padding: 0 116px 0 13px;
  border-radius: 10px;
  border: 1px solid rgba(244, 234, 216, 0.24);
  background: rgba(7, 13, 28, 0.86);
  color: var(--cream, #f4ead8);
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.04em;
  outline: none;
  user-select: text;
}
.lisao-lab-text-input:focus {
  border-color: var(--gold, #f0b872);
  box-shadow: 0 0 0 2px rgba(240, 184, 114, 0.18);
}
.lisao-lab-char-counter {
  position: absolute;
  right: 11px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: rgba(244, 234, 216, 0.58);
  pointer-events: none;
}
.lisao-lab-presets {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.lisao-lab-presets-label {
  font-size: 11px;
  color: rgba(244, 234, 216, 0.52);
  margin-right: 2px;
}
.lisao-lab-chip {
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(244, 234, 216, 0.15);
  background: rgba(244, 234, 216, 0.05);
  color: rgba(244, 234, 216, 0.82);
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.13s ease, border-color 0.13s ease, color 0.13s ease;
}
.lisao-lab-chip:hover {
  background: rgba(240, 184, 114, 0.16);
  border-color: rgba(240, 184, 114, 0.45);
  color: var(--gold, #f0b872);
}

/* Row 2: Local Offline APK / DB Drop Zone */
.lisao-lab-dropzone {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 12px;
  border-radius: 10px;
  border: 1px dashed rgba(125, 211, 199, 0.36);
  background: rgba(125, 211, 199, 0.05);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.lisao-lab-dropzone.is-dragover {
  border-color: var(--gold, #f0b872);
  background: rgba(240, 184, 114, 0.14);
}
.lisao-lab-dropzone.is-loaded {
  border-style: solid;
  border-color: rgba(125, 211, 199, 0.50);
  background: rgba(125, 211, 199, 0.10);
}
.lisao-lab-drop-main {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: 1;
}
.lisao-lab-drop-icon {
  color: var(--cyan, #7dd3c7);
  flex-shrink: 0;
  display: inline-flex;
}
.lisao-lab-drop-text {
  font-size: 12px;
  color: rgba(244, 234, 216, 0.86);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lisao-lab-drop-sub {
  font-size: 11px;
  color: rgba(125, 211, 199, 0.86);
  margin-left: 6px;
}
.lisao-lab-drop-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}
.lisao-lab-drop-progress {
  width: 160px;
  height: 6px;
  border-radius: 999px;
  background: rgba(244, 234, 216, 0.14);
  overflow: hidden;
}
.lisao-lab-drop-progress-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, var(--cyan, #7dd3c7), var(--gold, #f0b872));
  transition: width 0.15s ease;
}

/* Row 3: Synthesis Settings + CPU Concurrency Control */
.lisao-lab-settings-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-top: 2px;
}
.lisao-lab-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: rgba(244, 234, 216, 0.07);
  border: 1px solid rgba(244, 234, 216, 0.16);
}
.lisao-lab-seg-btn {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(244, 234, 216, 0.72);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.lisao-lab-seg-btn.is-active {
  background: var(--cream, #f4ead8);
  color: var(--ink, #1c1210);
}
.lisao-lab-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(244, 234, 216, 0.16);
  background: rgba(244, 234, 216, 0.05);
  color: rgba(244, 234, 216, 0.76);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.lisao-lab-toggle-pill.is-active {
  background: rgba(240, 184, 114, 0.18);
  border-color: rgba(240, 184, 114, 0.54);
  color: var(--gold, #f0b872);
}
.lisao-lab-toggle-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(244, 234, 216, 0.30);
}
.lisao-lab-toggle-pill.is-active .lisao-lab-toggle-dot {
  background: var(--gold, #f0b872);
}
.lisao-lab-ms-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.lisao-lab-ms-btn {
  height: 24px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid rgba(244, 234, 216, 0.14);
  background: rgba(244, 234, 216, 0.04);
  color: rgba(244, 234, 216, 0.70);
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  cursor: pointer;
}
.lisao-lab-ms-btn.is-active {
  background: rgba(240, 184, 114, 0.24);
  border-color: rgba(240, 184, 114, 0.65);
  color: var(--gold, #f0b872);
  font-weight: 700;
}
.lisao-lab-cpu-box {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  padding: 3px 10px;
  border-radius: 8px;
  border: 1px solid rgba(125, 211, 199, 0.26);
  background: rgba(125, 211, 199, 0.07);
}
.lisao-lab-cpu-label {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--cyan, #7dd3c7);
  white-space: nowrap;
}
.lisao-lab-cpu-slider {
  width: 92px;
  accent-color: var(--cyan, #7dd3c7);
  cursor: pointer;
}

/* Row 4: Focus Variety Polyphone Switcher Strip */
.lisao-lab-poly-strip {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 12px;
  border-radius: 10px;
  border: 1px solid rgba(240, 184, 114, 0.26);
  background: rgba(14, 23, 46, 0.76);
}
.lisao-lab-poly-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
}
.lisao-lab-poly-title {
  color: var(--gold, #f0b872);
  font-weight: 700;
}
.lisao-lab-poly-hint {
  color: rgba(244, 234, 216, 0.56);
  font-size: 11px;
}
.lisao-lab-poly-pills {
  display: flex;
  align-items: center;
  gap: 5px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.lisao-lab-poly-pills::-webkit-scrollbar {
  height: 4px;
}
.lisao-lab-poly-pills::-webkit-scrollbar-thumb {
  background: rgba(244, 234, 216, 0.22);
  border-radius: 999px;
}
.lisao-lab-char-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid rgba(244, 234, 216, 0.14);
  background: rgba(244, 234, 216, 0.05);
  color: var(--cream, #f4ead8);
  font-family: inherit;
  font-size: 12px;
  cursor: default;
  flex-shrink: 0;
}
.lisao-lab-char-pill.is-poly {
  border-color: rgba(240, 184, 114, 0.52);
  background: rgba(240, 184, 114, 0.12);
  cursor: pointer;
}
.lisao-lab-char-pill.is-poly:hover {
  background: rgba(240, 184, 114, 0.24);
  border-color: var(--gold, #f0b872);
}
.lisao-lab-char-pill.is-overridden {
  border-color: var(--cyan, #7dd3c7);
  background: rgba(125, 211, 199, 0.16);
}
.lisao-lab-char-han {
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-weight: 800;
  font-size: 13.5px;
}
.lisao-lab-char-ipa {
  font-family: var(--font-ipa, sans-serif);
  font-size: 12px;
  color: rgba(244, 234, 216, 0.82);
}
.lisao-lab-poly-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--gold, #f0b872);
  flex-shrink: 0;
}

/* Polyphone Candidate Popover */
.lisao-lab-popover {
  position: fixed;
  z-index: 95;
  width: min(360px, 90vw);
  max-height: 290px;
  overflow-y: auto;
  padding: 8px;
  border-radius: 12px;
  background: rgba(10, 17, 36, 0.98);
  border: 1px solid rgba(240, 184, 114, 0.55);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(18px);
  color: var(--cream, #f4ead8);
}
.lisao-lab-popover-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 6px 7px;
  border-bottom: 1px solid rgba(244, 234, 216, 0.12);
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--gold, #f0b872);
  font-weight: 700;
}
.lisao-lab-cand-btn {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 7px 9px;
  margin-top: 3px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: rgba(244, 234, 216, 0.04);
  color: var(--cream, #f4ead8);
  text-align: left;
  cursor: pointer;
}
.lisao-lab-cand-btn:hover {
  background: rgba(244, 234, 216, 0.12);
}
.lisao-lab-cand-btn.is-selected {
  background: rgba(229, 72, 43, 0.22);
  border-color: rgba(229, 72, 43, 0.68);
}
.lisao-lab-cand-ipa-line {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.lisao-lab-cand-display {
  font-family: var(--font-ipa, sans-serif);
  font-size: 14.5px;
  color: var(--cream, #f4ead8);
}
.lisao-lab-cand-synth {
  font-family: var(--font-ipa, sans-serif);
  font-size: 12.5px;
  color: var(--cyan, #7dd3c7);
}
.lisao-lab-cand-tag {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(240, 184, 114, 0.22);
  color: var(--gold, #f0b872);
}
.lisao-lab-cand-note {
  font-size: 11px;
  color: rgba(244, 234, 216, 0.64);
  line-height: 1.4;
}

/* Row 5: Two-Pane Qualifying Variety Selector */
.lisao-lab-selector-bar {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px 18px;
  border-bottom: 1px solid rgba(244, 234, 216, 0.10);
  background: rgba(8, 14, 29, 0.64);
  flex-shrink: 0;
}
.lisao-lab-summary-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.lisao-lab-summary-text {
  font-size: 12px;
  color: rgba(244, 234, 216, 0.84);
}
.lisao-lab-summary-text strong {
  color: var(--gold, #f0b872);
  font-family: var(--font-mono, monospace);
}
.lisao-lab-batch-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.lisao-lab-selected-badge {
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(229, 72, 43, 0.24);
  border: 1px solid rgba(229, 72, 43, 0.62);
  color: #fff;
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  font-weight: 700;
}
.lisao-lab-filter-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.lisao-lab-kind-tabs {
  display: inline-flex;
  gap: 4px;
}
.lisao-lab-kind-tab {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid rgba(244, 234, 216, 0.14);
  background: rgba(244, 234, 216, 0.05);
  color: rgba(244, 234, 216, 0.80);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.lisao-lab-kind-tab.is-active {
  background: var(--accent, #e5482b);
  border-color: var(--accent, #e5482b);
  color: #fff;
}
.lisao-lab-search {
  flex: 1;
  min-width: 180px;
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid rgba(244, 234, 216, 0.18);
  background: rgba(7, 12, 26, 0.82);
  color: var(--cream, #f4ead8);
  font-family: inherit;
  font-size: 12px;
  outline: none;
  user-select: text;
}
.lisao-lab-search:focus {
  border-color: var(--accent-bright, #ff6e52);
}
.lisao-lab-prov-panel {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 7px;
  border-radius: 9px;
  background: rgba(6, 11, 24, 0.88);
  border: 1px solid rgba(244, 234, 216, 0.14);
  max-height: 112px;
  overflow-y: auto;
}
.lisao-lab-prov-panel[hidden] {
  display: none;
}

.lisao-lab-split {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.lisao-lab-rail {
  width: 176px;
  flex-shrink: 0;
  overflow-y: auto;
  padding: 8px 8px 18px;
  border-right: 1px solid rgba(244, 234, 216, 0.10);
  background: rgba(7, 13, 27, 0.56);
}
.lisao-lab-list {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 8px 14px 20px;
}
.lisao-lab-rail::-webkit-scrollbar,
.lisao-lab-list::-webkit-scrollbar,
.lisao-lab-prov-panel::-webkit-scrollbar,
.lisao-lab-popover::-webkit-scrollbar {
  width: 6px;
}
.lisao-lab-rail::-webkit-scrollbar-thumb,
.lisao-lab-list::-webkit-scrollbar-thumb,
.lisao-lab-prov-panel::-webkit-scrollbar-thumb,
.lisao-lab-popover::-webkit-scrollbar-thumb {
  background: rgba(244, 234, 216, 0.20);
  border-radius: 999px;
}

.lisao-lab-row-wrap {
  border-radius: 9px;
  border: 1px solid transparent;
  margin-top: 3px;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.lisao-lab-row-wrap:hover {
  background: rgba(244, 234, 216, 0.05);
}
.lisao-lab-row-wrap.is-focused {
  background: rgba(240, 184, 114, 0.09);
  border-color: rgba(240, 184, 114, 0.42);
}
.lisao-lab-row-wrap.is-checked {
  background: rgba(229, 72, 43, 0.10);
}
.lisao-lab-row-wrap.is-checked.is-focused {
  border-color: rgba(229, 72, 43, 0.60);
}
.lisao-lab-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 10px;
  cursor: pointer;
}
.lisao-lab-checkbox {
  width: 16px;
  height: 16px;
  accent-color: var(--accent, #e5482b);
  cursor: pointer;
  flex-shrink: 0;
}
.lisao-lab-row-meta {
  flex: 1;
  min-width: 0;
}
.lisao-lab-row-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.lisao-lab-row-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--cream, #f4ead8);
}
.lisao-lab-row-sub {
  font-size: 11px;
  color: rgba(125, 211, 199, 0.85);
}
.lisao-lab-src-pill {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(244, 234, 216, 0.18);
  color: rgba(244, 234, 216, 0.65);
}
.lisao-lab-src-pill.is-mcp {
  border-color: rgba(125, 211, 199, 0.48);
  color: var(--cyan, #7dd3c7);
}
.lisao-lab-row-ipa {
  margin-top: 2px;
  font-family: var(--font-ipa, sans-serif);
  font-size: 12px;
  color: rgba(244, 234, 216, 0.68);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lisao-lab-row-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
.lisao-lab-status-pill {
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid rgba(244, 234, 216, 0.16);
  color: rgba(244, 234, 216, 0.62);
  white-space: nowrap;
}
.lisao-lab-status-pill.is-running {
  border-color: rgba(240, 184, 114, 0.62);
  background: rgba(240, 184, 114, 0.16);
  color: var(--gold, #f0b872);
}
.lisao-lab-status-pill.is-ready {
  border-color: rgba(125, 211, 199, 0.62);
  background: rgba(125, 211, 199, 0.16);
  color: var(--cyan, #7dd3c7);
}
.lisao-lab-status-pill.is-stale {
  border-color: rgba(240, 184, 114, 0.52);
  color: var(--gold, #f0b872);
}
.lisao-lab-status-pill.is-error {
  border-color: rgba(229, 72, 43, 0.62);
  background: rgba(229, 72, 43, 0.18);
  color: #ff8e78;
}
.lisao-lab-inline-poly {
  padding: 6px 10px 8px 34px;
  border-top: 1px dashed rgba(240, 184, 114, 0.22);
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.lisao-lab-empty {
  padding: 32px 16px;
  text-align: center;
  font-size: 13px;
  color: rgba(244, 234, 216, 0.56);
}
.lisao-lab-load-more {
  width: 100%;
  margin-top: 10px;
}

/* Row 6: Progress & Transport Footer */
.lisao-lab-footer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 18px 13px;
  border-top: 1px solid rgba(244, 234, 216, 0.14);
  background: rgba(8, 14, 28, 0.92);
  flex-shrink: 0;
}
.lisao-lab-prog-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.lisao-lab-prog-wrap[hidden] {
  display: none;
}
.lisao-lab-prog-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(244, 234, 216, 0.12);
  overflow: hidden;
}
.lisao-lab-prog-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--accent, #e5482b) 0%, var(--gold, #f0b872) 100%);
  transition: width 0.2s ease;
}
.lisao-lab-prog-text {
  font-size: 12px;
  color: rgba(244, 234, 216, 0.86);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.lisao-lab-footer-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.lisao-lab-footer-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Floating Mini Progress Pill (Centered just above dock during active background synthesis) */
.lisao-lab-mini-pill {
  position: fixed;
  bottom: 84px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 45;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(11, 19, 38, 0.92);
  border: 1px solid rgba(240, 184, 114, 0.42);
  backdrop-filter: blur(16px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.48);
  color: var(--cream, #f4ead8);
  font-family: var(--font-sans, sans-serif);
  font-size: 12px;
  font-weight: 600;
}
.lisao-lab-mini-pill[hidden] {
  display: none;
}
.lisao-lab-download-toast {
  bottom: 24px;
  pointer-events: none;
  max-width: min(520px, calc(100vw - 32px));
}
.lisao-lab-download-toast .lisao-lab-mini-text {
  white-space: normal;
  overflow-wrap: anywhere;
}
.lisao-lab-mini-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent, #e5482b);
  flex-shrink: 0;
}
.lisao-lab-mini-dot.is-pulsing {
  animation: lisaoLabPulse 1s ease-in-out infinite;
}
.lisao-lab-mini-dot.is-done {
  background: var(--cyan, #7dd3c7);
}
@keyframes lisaoLabPulse {
  0%, 100% { transform: scale(0.8); opacity: 0.45; }
  50% { transform: scale(1.25); opacity: 1; }
}
.lisao-lab-mini-text {
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  color: var(--cream, #f4ead8);
  white-space: nowrap;
}
`;

function candidateDisplayIpa(cand: FlexibleCandidate): string {
  return (cand.displayIpa ?? cand.ipa ?? '').trim();
}

function candidateSynthIpa(cand: FlexibleCandidate): string {
  return (cand.synthIpa ?? cand.ipa ?? '').trim();
}

function formatEta(etaSec: number | null, lang: LisaoLabLang): string {
  if (etaSec === null || !Number.isFinite(etaSec)) return labT('etaCalc', undefined, lang);
  if (etaSec <= 0) return labT('etaSoon', undefined, lang);
  if (etaSec < 60) return labT('etaSec', { s: Math.round(etaSec) }, lang);
  const m = Math.floor(etaSec / 60);
  const s = Math.round(etaSec % 60);
  return labT('etaMinSec', { m, s }, lang);
}

function sanitizeFilenamePart(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|\s]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 28) || 'voxfigura';
}

function makeSvgIcon(pathD: string, size = 14, filled = false): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  if (filled) {
    svg.setAttribute('fill', 'currentColor');
  } else {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  }
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', pathD);
  svg.appendChild(path);
  return svg;
}

function groupKeyOf(item: CustomVarietyMatch): string {
  const prefix = item.kind === 'historical' ? '历史音系' : '现代方言';
  return `${prefix} · ${item.partition || (item.kind === 'historical' ? '历史拟音' : '其他')}`;
}

function countPolyphones(item: CustomVarietyMatch): number {
  let count = 0;
  for (const s of item.syllables) {
    if (s.candidates.length > 1) count++;
  }
  return count;
}

function applyCandidateOverrides(
  base: CustomVarietyMatch,
  overrideMap: ReadonlyMap<number, number> | undefined,
): CustomVarietyMatch {
  if (!overrideMap || overrideMap.size === 0) return base;
  let changed = false;
  const isHistorical = base.kind === 'historical';
  const nextSyllables: ScreenedSyllableReading[] = base.syllables.map((syl, idx) => {
    const chosen = overrideMap.get(idx);
    if (chosen === undefined || chosen < 0 || chosen >= syl.candidates.length) {
      return syl;
    }
    const cand = syl.candidates[chosen] as FlexibleCandidate;
    const rawDisplay = candidateDisplayIpa(cand);
    const rawSynth = candidateSynthIpa(cand);
    let displayIpa = rawDisplay;
    let synthIpa = rawSynth;
    let retroflexFixed = false;
    if (cand.displayIpa === undefined && cand.synthIpa === undefined && !isHistorical) {
      const norm = normalizeModernRetroflexR(
        rawDisplay,
        rawSynth,
        false,
        `${base.title} ${base.subtitle} ${base.partition}`,
      );
      displayIpa = norm.displayIpa;
      synthIpa = norm.synthIpa;
      retroflexFixed = norm.fixed;
    } else if (!isHistorical && displayIpa !== synthIpa && displayIpa.includes('r') && synthIpa.includes('ɻ')) {
      retroflexFixed = true;
    }
    const toneLevels = cand.toneLevels || extractChaoDigits(displayIpa);
    if (
      displayIpa === syl.displayIpa
      && synthIpa === syl.synthIpa
      && toneLevels === syl.toneLevels
    ) {
      return syl;
    }
    changed = true;
    return {
      ...syl,
      displayIpa,
      rawIpa: cand.raw || rawDisplay,
      synthIpa,
      toneLevels,
      retroflexFixed,
    };
  });
  if (!changed) return base;
  return {
    ...base,
    syllables: nextSyllables,
    previewIpa: nextSyllables.map((s) => s.displayIpa).join(' '),
  };
}

function toPlaylistItem(
  res: SynthesizedCustomItem,
  oneBasedIndex: number,
  sentenceText: string,
  lang: LisaoLabLang,
  timingLabel?: string,
): CustomPlaylistItem {
  const v = res.item;
  return {
    index: oneBasedIndex,
    id: v.id,
    kind: v.kind,
    source: v.source,
    title: v.title,
    seal: v.seal,
    subtitle: v.subtitle,
    category: v.category,
    partition: v.partition,
    subPartition: v.subPartition,
    province: v.province,
    regionTag: v.regionTag,
    isIsland: v.isIsland,
    isNaturalIntonation: v.isNaturalIntonation,
    toneNote: v.toneNote,
    footnoteText: localizeLabFootnote(v.source, lang),
    wordCount: v.wordCount,
    previewIpa: v.previewIpa,
    voice: res.voice,
    geom: res.geom,
    audioUrl: res.audioUrl,
    wavBuffer: res.wavBuffer,
    durationSec: res.durationSec,
    planMode: res.planMode,
    sentenceText,
    ...(timingLabel ? { timingLabel } : {}),
  };
}

export class LisaoLabController {
  private readonly appBase: string;
  private readonly hub: LexiconHub;
  private readonly engine: CustomBatchSynthEngine;
  private hostApi: LisaoLabHostApi = {};
  private mountParent: HTMLElement | null = null;
  private mounted = false;

  // UI & Mode State
  private lang: LisaoLabLang = getActiveLabLang();
  private mode: LisaoPageMode = 'preset';
  private panelOpen = false;
  private hasInitialScreened = false;
  private isScreening = false;
  private sentenceInputText: string = PRESET_POEMS[0];
  private currentSentence: ParsedCustomSentence = parseCustomSentence(PRESET_POEMS[0]);
  private summary: ScreeningSummary | null = null;
  private voice: LabVoiceId = 'male';
  private equalEnabled = true;
  private equalMs = 300;
  private interCharGapMs = 0;
  private minConsonantEnabled = true;
  private cpuPct = 80;

  // Filter & Selection State
  private filterKind: 'all' | 'historical' | 'dialect' = 'all';
  private filterPartition = 'all';
  private filterProvince = 'all';
  private filterSearch = '';
  private provincePanelOpen = false;
  private listDisplayLimit = LIST_PAGE_SIZE;
  private readonly selectedIds = new Set<string>();
  private focusedVarietyId = '';
  private readonly expandedInlinePolyIds = new Set<string>();
  private readonly overridesByVariety = new Map<string, Map<number, number>>();

  // Synthesis & Playlist State
  private batchPhase: BatchPhase = 'idle';
  private lastBatchProgress: BatchProgress | null = null;
  private readonly itemStates = new Map<string, ItemSynthState>();
  private readonly itemErrors = new Map<string, string>();
  private readonly readyMap = new Map<string, CustomPlaylistItem>();
  private playlistOrder: string[] = [];
  private liveStreamingToStage = false;
  private batchRunSeq = 0;

  // DOM References
  private backdropEl: HTMLDivElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private titleEl: HTMLHeadingElement | null = null;
  private subtitleEl: HTMLSpanElement | null = null;
  private closeBtnEl: HTMLButtonElement | null = null;
  private miniPillEl: HTMLDivElement | null = null;
  private downloadToastEl: HTMLDivElement | null = null;
  private downloadToastTimer: ReturnType<typeof setTimeout> | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private textInputEl: HTMLInputElement | null = null;
  private charCounterEl: HTMLSpanElement | null = null;
  private screenBtnEl: HTMLButtonElement | null = null;
  private screenBtnLabelEl: Text | null = null;
  private presetsLabelEl: HTMLSpanElement | null = null;
  private dropzoneEl: HTMLDivElement | null = null;
  private fileInputEl: HTMLInputElement | null = null;
  private dropTextEl: HTMLSpanElement | null = null;
  private dropProgressWrapEl: HTMLDivElement | null = null;
  private dropProgressFillEl: HTMLDivElement | null = null;
  private dropBrowseBtnEl: HTMLButtonElement | null = null;
  private dropUnloadBtnEl: HTMLButtonElement | null = null;
  private voiceSegEl: HTMLDivElement | null = null;
  private voiceMaleBtnEl: HTMLButtonElement | null = null;
  private voiceFemaleBtnEl: HTMLButtonElement | null = null;
  private equalToggleEl: HTMLButtonElement | null = null;
  private equalToggleLabelEl: Text | null = null;
  private equalMsWrapEl: HTMLDivElement | null = null;
  private gapLabelEl: HTMLSpanElement | null = null;
  private gapWrapEl: HTMLDivElement | null = null;
  private aspToggleEl: HTMLButtonElement | null = null;
  private aspToggleLabelEl: Text | null = null;
  private cpuSliderEl: HTMLInputElement | null = null;
  private cpuLabelEl: HTMLSpanElement | null = null;
  private polyStripEl: HTMLDivElement | null = null;
  private summaryTextEl: HTMLDivElement | null = null;
  private batchAllHistBtnEl: HTMLButtonElement | null = null;
  private batchTop12BtnEl: HTMLButtonElement | null = null;
  private batchSelectFilteredBtnEl: HTMLButtonElement | null = null;
  private batchClearBtnEl: HTMLButtonElement | null = null;
  private selectedBadgeEl: HTMLSpanElement | null = null;
  private readonly kindTabEls = new Map<'all' | 'historical' | 'dialect', HTMLButtonElement>();
  private provBtnEl: HTMLButtonElement | null = null;
  private provPanelEl: HTMLDivElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private railEl: HTMLElement | null = null;
  private listEl: HTMLDivElement | null = null;
  private progWrapEl: HTMLDivElement | null = null;
  private progFillEl: HTMLDivElement | null = null;
  private progTextLeftEl: HTMLSpanElement | null = null;
  private progTextRightEl: HTMLSpanElement | null = null;
  private startBtnEl: HTMLButtonElement | null = null;
  private pauseBtnEl: HTMLButtonElement | null = null;
  private cancelBtnEl: HTMLButtonElement | null = null;
  private streamPlayBtnEl: HTMLButtonElement | null = null;
  private modePresetBtnEl: HTMLButtonElement | null = null;
  private miniDotEl: HTMLSpanElement | null = null;
  private miniTextEl: HTMLSpanElement | null = null;
  private miniOpenBtnEl: HTMLButtonElement | null = null;
  private miniPauseBtnEl: HTMLButtonElement | null = null;
  private miniWavBtnEl: HTMLButtonElement | null = null;
  private miniPresetBtnEl: HTMLButtonElement | null = null;

  private readonly onDocPointerDown = (e: PointerEvent) => {
    if (this.popoverEl && !this.popoverEl.contains(e.target as Node)) {
      this.closePopover();
    }
  };

  constructor(appBase?: string) {
    this.appBase = resolveAppAssetsBase(appBase);
    this.hub = new LexiconHub(this.appBase);
    this.engine = new CustomBatchSynthEngine();
  }

  mount(hostApi: LisaoLabHostApi = {}): void {
    this.hostApi = { ...this.hostApi, ...hostApi };
    if (hostApi.initialVoice) {
      this.voice = hostApi.initialVoice;
    }
    if (hostApi.lang) {
      this.lang = setActiveLabLang(hostApi.lang);
      this.hub.setLang(this.lang);
    }
    if (this.mounted) {
      if (hostApi.lang) {
        this.setLang(hostApi.lang);
      } else {
        this.syncSettingsUI();
        this.syncMiniPill();
      }
      return;
    }

    this.injectStyles();
    const targetParent =
      hostApi.container
      ?? document.getElementById('viewport-shell')
      ?? document.body;
    this.mountParent = targetParent;
    this.buildDom(targetParent);
    document.addEventListener('pointerdown', this.onDocPointerDown);
    this.mounted = true;
    this.applyStaticTexts();
    this.syncSettingsUI();
    this.syncDropzoneUI(this.hub.getMcpDictState());
    this.syncFooterUI();
    this.syncMiniPill();
  }

  unmount(): void {
    this.closePopover();
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    this.engine.dispose();
    this.revokeAllReadyAudio();
    this.backdropEl?.remove();
    this.overlayEl?.remove();
    this.miniPillEl?.remove();
    if (this.downloadToastTimer !== null) {
      clearTimeout(this.downloadToastTimer);
      this.downloadToastTimer = null;
    }
    this.downloadToastEl?.remove();
    this.backdropEl = null;
    this.overlayEl = null;
    this.miniPillEl = null;
    this.downloadToastEl = null;
    this.kindTabEls.clear();
    this.mountParent = null;
    this.mounted = false;
  }

  getLang(): LisaoLabLang {
    return this.lang;
  }

  setLang(lang: string): void {
    const next = setActiveLabLang(lang);
    this.lang = next;
    this.hub.setLang(next);
    for (const [id, item] of this.readyMap.entries()) {
      this.readyMap.set(id, {
        ...item,
        footnoteText: localizeLabFootnote(item.source, next),
      });
    }
    if (!this.mounted) return;
    this.closePopover();
    this.applyStaticTexts();
    this.updateCharCounter();
    this.syncDropzoneUI(this.hub.getMcpDictState());
    this.syncSettingsUI();
    this.renderFocusPolyphoneStrip();
    this.renderProvincePanel();
    if (this.summary || this.hasInitialScreened) {
      this.renderVarietySelector();
    } else {
      if (this.summaryTextEl) {
        this.summaryTextEl.textContent = labT('summaryInitial', undefined, next);
      }
      this.syncSelectionCounters();
    }
    this.syncFooterUI();
    this.syncMiniPill();
    if (this.mode === 'custom' && this.readyMap.size > 0) {
      const ordered = this.buildOrderedPlaylist();
      const currentIdx = this.hostApi.getActiveCustomIndex?.() ?? 0;
      this.hostApi.onCustomPlaylistUpdated?.(ordered, Math.min(currentIdx, ordered.length - 1), false);
    }
  }

  private applyStaticTexts(): void {
    const l = this.lang;
    this.overlayEl?.setAttribute('aria-label', labT('dialogAria', undefined, l));
    if (this.titleEl) this.titleEl.textContent = labT('title', undefined, l);
    if (this.subtitleEl) this.subtitleEl.textContent = labT('subtitle', undefined, l);
    if (this.modePresetBtnEl) this.modePresetBtnEl.textContent = labT('backToPreset', undefined, l);
    this.closeBtnEl?.setAttribute('aria-label', labT('closeDialogAria', undefined, l));
    this.railEl?.setAttribute('aria-label', labT('railAria', undefined, l));
    if (this.textInputEl) this.textInputEl.placeholder = labT('inputPlaceholder', undefined, l);
    if (this.screenBtnLabelEl) this.screenBtnLabelEl.nodeValue = labT('screenBtn', undefined, l);
    if (this.presetsLabelEl) this.presetsLabelEl.textContent = labT('presetsLabel', undefined, l);
    if (this.dropUnloadBtnEl) this.dropUnloadBtnEl.textContent = labT('dropUnload', undefined, l);
    this.voiceSegEl?.setAttribute('aria-label', labT('voiceAria', undefined, l));
    if (this.voiceMaleBtnEl) this.voiceMaleBtnEl.textContent = labT('voiceMale', undefined, l);
    if (this.voiceFemaleBtnEl) this.voiceFemaleBtnEl.textContent = labT('voiceFemale', undefined, l);
    if (this.equalToggleLabelEl) this.equalToggleLabelEl.nodeValue = labT('equalDur', undefined, l);
    if (this.gapLabelEl) this.gapLabelEl.textContent = labT('interCharGap', undefined, l);
    this.gapWrapEl?.setAttribute('aria-label', labT('interCharGapAria', undefined, l));
    if (this.aspToggleLabelEl) this.aspToggleLabelEl.nodeValue = labT('aspFloor', undefined, l);
    this.cpuSliderEl?.setAttribute('aria-label', labT('cpuAria', undefined, l));
    if (this.batchAllHistBtnEl) this.batchAllHistBtnEl.textContent = labT('batchAllHist', undefined, l);
    if (this.batchTop12BtnEl) this.batchTop12BtnEl.textContent = labT('batchTop12', undefined, l);
    if (this.batchSelectFilteredBtnEl) this.batchSelectFilteredBtnEl.textContent = labT('batchSelectFiltered', undefined, l);
    if (this.batchClearBtnEl) this.batchClearBtnEl.textContent = labT('batchClear', undefined, l);
    const tabAll = this.kindTabEls.get('all');
    const tabHist = this.kindTabEls.get('historical');
    const tabDia = this.kindTabEls.get('dialect');
    if (tabAll) tabAll.textContent = labT('kindAll', undefined, l);
    if (tabHist) tabHist.textContent = labT('kindHist', undefined, l);
    if (tabDia) tabDia.textContent = labT('kindDia', undefined, l);
    if (this.provBtnEl) {
      this.provBtnEl.textContent =
        this.filterProvince === 'all'
          ? labT('allProvinces', undefined, l)
          : labT('provinceSelected', { prov: localizeLabProvince(this.filterProvince, l) }, l);
    }
    if (this.searchInputEl) this.searchInputEl.placeholder = labT('searchPlaceholder', undefined, l);
    if (this.cancelBtnEl) this.cancelBtnEl.textContent = labT('btnCancel', undefined, l);
    if (this.miniOpenBtnEl) this.miniOpenBtnEl.textContent = labT('miniOpenLab', undefined, l);
    if (this.miniWavBtnEl) this.miniWavBtnEl.textContent = labT('miniDownloadWav', undefined, l);
    if (this.miniPresetBtnEl) this.miniPresetBtnEl.textContent = labT('miniBackPreset', undefined, l);
  }

  openCustomPanel(): void {
    if (!this.mounted) this.mount();
    this.panelOpen = true;
    this.backdropEl?.classList.add('is-open');
    this.overlayEl?.classList.add('is-open');
    this.overlayEl?.setAttribute('aria-hidden', 'false');
    this.syncMiniPill();
    this.hostApi.onPanelVisibilityChange?.(true);

    if (!this.hasInitialScreened && !this.isScreening) {
      this.hasInitialScreened = true;
      void this.runScreening(this.sentenceInputText);
    }
  }

  closeCustomPanel(): void {
    this.closePopover();
    this.panelOpen = false;
    this.backdropEl?.classList.remove('is-open');
    this.overlayEl?.classList.remove('is-open');
    this.overlayEl?.setAttribute('aria-hidden', 'true');
    this.syncMiniPill();
    this.hostApi.onPanelVisibilityChange?.(false);
  }

  toggleCustomPanel(): void {
    if (this.panelOpen) this.closeCustomPanel();
    else this.openCustomPanel();
  }

  isPanelOpen(): boolean {
    return this.panelOpen;
  }

  setMode(mode: LisaoPageMode): void {
    this.mode = mode;
    if (mode === 'preset') {
      this.liveStreamingToStage = false;
    }
    this.hostApi.setMode?.(mode);
    this.syncMiniPill();
  }

  setVoice(voice: LabVoiceId): void {
    if (this.voice === voice) return;
    this.voice = voice;
    this.syncSettingsUI();
  }

  getPlaylist(): readonly CustomPlaylistItem[] {
    return this.buildOrderedPlaylist();
  }

  getStatus(): LabRuntimeStatus {
    return {
      mode: this.mode,
      panelOpen: this.panelOpen,
      batchPhase: this.batchPhase,
      readyCount: this.readyMap.size,
      selectedCount: this.selectedIds.size,
      mcpdictLoaded: this.hub.getMcpDictState().loaded,
    };
  }

  pauseBatch(): void {
    this.engine.pause();
    this.batchPhase = this.engine.currentPhase;
    this.syncFooterUI();
    this.syncMiniPill();
  }

  resumeBatch(): void {
    this.engine.resume();
    this.batchPhase = this.engine.currentPhase;
    this.syncFooterUI();
    this.syncMiniPill();
  }

  cancelBatch(): void {
    this.batchRunSeq++;
    this.engine.cancel();
    this.batchPhase = 'cancelled';
    for (const [id, st] of this.itemStates.entries()) {
      if (st === 'running') this.itemStates.set(id, 'pending');
    }
    this.renderVarietyList();
    this.syncFooterUI();
    this.syncMiniPill();
  }

  downloadItemWav(idOrIndex: string | number): boolean {
    const playlist = this.buildOrderedPlaylist();
    let target: CustomPlaylistItem | undefined;
    if (typeof idOrIndex === 'number') {
      target = playlist[idOrIndex];
    } else {
      target = this.readyMap.get(idOrIndex);
    }
    if (!target) return false;

    const blob = new Blob([target.wavBuffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const sentPart = sanitizeFilenamePart(target.sentenceText);
    const titlePart = sanitizeFilenamePart(target.title);
    const filename = `VoxFigura_${titlePart}_${sentPart}_${target.voice}.wav`;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.showDownloadToast(filename);
    return true;
  }

  private showDownloadToast(label: string): void {
    if (typeof document === 'undefined') return;
    if (this.downloadToastTimer !== null) {
      clearTimeout(this.downloadToastTimer);
      this.downloadToastTimer = null;
    }
    if (!this.downloadToastEl) {
      const toast = document.createElement('div');
      toast.className = 'lisao-lab-mini-pill lisao-lab-download-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      const dot = document.createElement('span');
      dot.className = 'lisao-lab-mini-dot is-done';
      const text = document.createElement('span');
      text.className = 'lisao-lab-mini-text';
      toast.append(dot, text);
      (this.mountParent ?? document.body).appendChild(toast);
      this.downloadToastEl = toast;
    }
    const textEl = this.downloadToastEl.querySelector('.lisao-lab-mini-text');
    if (textEl) {
      textEl.textContent = labT('downloadSavedDefault', { label }, this.lang);
    }
    this.downloadToastEl.hidden = false;
    this.downloadToastTimer = setTimeout(() => {
      if (this.downloadToastEl) this.downloadToastEl.hidden = true;
      this.downloadToastTimer = null;
    }, 4200);
  }

  /* ── Style & DOM Construction ────────────────────────────────────────── */

  private injectStyles(): void {
    if (document.getElementById(STYLE_ELEMENT_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = LAB_STYLES;
    document.head.appendChild(style);
  }

  private buildDom(parent: HTMLElement): void {
    // Backdrop
    const backdrop = document.createElement('div');
    backdrop.className = 'lisao-lab-backdrop';
    backdrop.addEventListener('click', () => this.closeCustomPanel());
    this.backdropEl = backdrop;

    // Main Overlay Workbench
    const overlay = document.createElement('section');
    overlay.className = 'lisao-lab-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', labT('dialogAria', undefined, this.lang));
    overlay.setAttribute('aria-hidden', 'true');
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (this.popoverEl) {
          this.closePopover();
        } else {
          this.closeCustomPanel();
        }
      }
    });
    this.overlayEl = overlay;

    // Header
    const header = document.createElement('header');
    header.className = 'lisao-lab-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'lisao-lab-title-group';
    const h2 = document.createElement('h2');
    h2.className = 'lisao-lab-title';
    h2.textContent = labT('title', undefined, this.lang);
    this.titleEl = h2;
    const sub = document.createElement('span');
    sub.className = 'lisao-lab-subtitle';
    sub.textContent = labT('subtitle', undefined, this.lang);
    this.subtitleEl = sub;
    titleGroup.append(h2, sub);

    const headerActions = document.createElement('div');
    headerActions.className = 'lisao-lab-header-actions';

    const modePresetBtn = document.createElement('button');
    modePresetBtn.type = 'button';
    modePresetBtn.className = 'lisao-lab-btn is-sm';
    modePresetBtn.textContent = labT('backToPreset', undefined, this.lang);
    modePresetBtn.addEventListener('click', () => {
      this.setMode('preset');
      this.closeCustomPanel();
    });
    this.modePresetBtnEl = modePresetBtn;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lisao-lab-btn is-icon';
    closeBtn.setAttribute('aria-label', labT('closeDialogAria', undefined, this.lang));
    closeBtn.appendChild(makeSvgIcon('M4 4l8 8M12 4l-8 8', 15));
    closeBtn.addEventListener('click', () => this.closeCustomPanel());
    this.closeBtnEl = closeBtn;

    headerActions.append(modePresetBtn, closeBtn);
    header.append(titleGroup, headerActions);

    // Top Section (Rows 1..4)
    const topSection = document.createElement('div');
    topSection.className = 'lisao-lab-top-section';
    topSection.append(
      this.buildRow1Sentence(),
      this.buildRow2Dropzone(),
      this.buildRow3Settings(),
      this.buildRow4PolyStrip(),
    );

    // Row 5 Selector Bar + Two-Pane Split
    const selectorBar = this.buildRow5SelectorBar();
    const split = document.createElement('div');
    split.className = 'lisao-lab-split';
    const rail = document.createElement('nav');
    rail.className = 'lisao-lab-rail';
    rail.setAttribute('aria-label', labT('railAria', undefined, this.lang));
    this.railEl = rail;

    const list = document.createElement('div');
    list.className = 'lisao-lab-list';
    this.listEl = list;
    split.append(rail, list);

    // Row 6 Footer
    const footer = this.buildRow6Footer();

    overlay.append(header, topSection, selectorBar, split, footer);

    // Floating Mini Progress Pill (shown on stage while overlay is closed)
    const miniPill = this.buildMiniPill();

    parent.append(backdrop, overlay, miniPill);
    this.updateCharCounter();
  }

  private buildRow1Sentence(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'lisao-lab-row1';

    const inputLine = document.createElement('div');
    inputLine.className = 'lisao-lab-input-line';

    const textWrap = document.createElement('div');
    textWrap.className = 'lisao-lab-text-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'lisao-lab-text-input';
    input.maxLength = 40;
    input.value = this.sentenceInputText;
    input.placeholder = labT('inputPlaceholder', undefined, this.lang);
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      this.sentenceInputText = input.value;
      this.currentSentence = parseCustomSentence(input.value);
      this.updateCharCounter();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.runScreening(input.value);
      }
    });
    this.textInputEl = input;

    const counter = document.createElement('span');
    counter.className = 'lisao-lab-char-counter';
    this.charCounterEl = counter;
    textWrap.append(input, counter);

    const screenBtn = document.createElement('button');
    screenBtn.type = 'button';
    screenBtn.className = 'lisao-lab-btn is-primary';
    const screenBtnLabel = document.createTextNode(labT('screenBtn', undefined, this.lang));
    this.screenBtnLabelEl = screenBtnLabel;
    screenBtn.append(makeSvgIcon('M7 2.5a4.5 4.5 0 1 0 2.9 7.9l3.1 3.1', 14), screenBtnLabel);
    screenBtn.addEventListener('click', () => {
      void this.runScreening(this.textInputEl?.value ?? this.sentenceInputText);
    });
    this.screenBtnEl = screenBtn;

    inputLine.append(textWrap, screenBtn);

    const presets = document.createElement('div');
    presets.className = 'lisao-lab-presets';
    const label = document.createElement('span');
    label.className = 'lisao-lab-presets-label';
    label.textContent = labT('presetsLabel', undefined, this.lang);
    this.presetsLabelEl = label;
    presets.appendChild(label);

    for (const poem of PRESET_POEMS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lisao-lab-chip';
      chip.textContent = poem;
      chip.addEventListener('click', () => {
        this.sentenceInputText = poem;
        if (this.textInputEl) this.textInputEl.value = poem;
        this.currentSentence = parseCustomSentence(poem);
        this.updateCharCounter();
        void this.runScreening(poem);
      });
      presets.appendChild(chip);
    }

    row.append(inputLine, presets);
    return row;
  }

  private buildRow2Dropzone(): HTMLElement {
    const zone = document.createElement('div');
    zone.className = 'lisao-lab-dropzone';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.apk,.db,.sqlite,.sqlite3';
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void this.handleDroppedFile(file);
    });
    this.fileInputEl = fileInput;

    const main = document.createElement('div');
    main.className = 'lisao-lab-drop-main';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'lisao-lab-drop-icon';
    iconWrap.appendChild(makeSvgIcon('M3 10.5v2A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5v-2M8 2v8M5 7l3 3 3-3', 15));

    const text = document.createElement('span');
    text.className = 'lisao-lab-drop-text';
    this.dropTextEl = text;
    main.append(iconWrap, text);

    const actions = document.createElement('div');
    actions.className = 'lisao-lab-drop-actions';

    const progressWrap = document.createElement('div');
    progressWrap.className = 'lisao-lab-drop-progress';
    progressWrap.hidden = true;
    const progressFill = document.createElement('div');
    progressFill.className = 'lisao-lab-drop-progress-fill';
    progressWrap.appendChild(progressFill);
    this.dropProgressWrapEl = progressWrap;
    this.dropProgressFillEl = progressFill;

    const browseBtn = document.createElement('button');
    browseBtn.type = 'button';
    browseBtn.className = 'lisao-lab-btn is-sm is-cyan';
    browseBtn.textContent = labT('dropBrowse', undefined, this.lang);
    browseBtn.addEventListener('click', () => fileInput.click());
    this.dropBrowseBtnEl = browseBtn;

    const unloadBtn = document.createElement('button');
    unloadBtn.type = 'button';
    unloadBtn.className = 'lisao-lab-btn is-sm is-danger';
    unloadBtn.textContent = labT('dropUnload', undefined, this.lang);
    unloadBtn.hidden = true;
    unloadBtn.addEventListener('click', () => {
      void this.handleUnloadMcpDict();
    });
    this.dropUnloadBtnEl = unloadBtn;

    actions.append(progressWrap, browseBtn, unloadBtn);
    zone.append(fileInput, main, actions);

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      zone.classList.add('is-dragover');
    };
    zone.addEventListener('dragenter', onDragOver);
    zone.addEventListener('dragover', onDragOver);
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget as Node | null)) {
        zone.classList.remove('is-dragover');
      }
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.handleDroppedFile(file);
    });

    this.dropzoneEl = zone;
    return zone;
  }

  private buildRow3Settings(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'lisao-lab-settings-row';

    // Voice Segmented Toggle
    const voiceSeg = document.createElement('div');
    voiceSeg.className = 'lisao-lab-seg';
    voiceSeg.setAttribute('role', 'group');
    voiceSeg.setAttribute('aria-label', labT('voiceAria', undefined, this.lang));
    this.voiceSegEl = voiceSeg;

    const maleBtn = document.createElement('button');
    maleBtn.type = 'button';
    maleBtn.className = 'lisao-lab-seg-btn';
    maleBtn.textContent = labT('voiceMale', undefined, this.lang);
    maleBtn.addEventListener('click', () => {
      this.voice = 'male';
      this.syncSettingsUI();
    });
    this.voiceMaleBtnEl = maleBtn;

    const femaleBtn = document.createElement('button');
    femaleBtn.type = 'button';
    femaleBtn.className = 'lisao-lab-seg-btn';
    femaleBtn.textContent = labT('voiceFemale', undefined, this.lang);
    femaleBtn.addEventListener('click', () => {
      this.voice = 'female';
      this.syncSettingsUI();
    });
    this.voiceFemaleBtnEl = femaleBtn;
    voiceSeg.append(maleBtn, femaleBtn);

    // Equal Duration Toggle + ms selector pills
    const equalToggle = document.createElement('button');
    equalToggle.type = 'button';
    equalToggle.className = 'lisao-lab-toggle-pill';
    const eqDot = document.createElement('span');
    eqDot.className = 'lisao-lab-toggle-dot';
    const equalToggleLabel = document.createTextNode(labT('equalDur', undefined, this.lang));
    this.equalToggleLabelEl = equalToggleLabel;
    equalToggle.append(eqDot, equalToggleLabel);
    equalToggle.addEventListener('click', () => {
      this.equalEnabled = !this.equalEnabled;
      this.syncSettingsUI();
    });
    this.equalToggleEl = equalToggle;

    const msWrap = document.createElement('div');
    msWrap.className = 'lisao-lab-ms-group';
    for (const ms of EQUAL_MS_CHOICES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lisao-lab-ms-btn';
      btn.dataset.ms = String(ms);
      btn.textContent = `${ms}ms`;
      btn.addEventListener('click', () => {
        this.equalEnabled = true;
        this.equalMs = ms;
        this.syncSettingsUI();
      });
      msWrap.appendChild(btn);
    }
    this.equalMsWrapEl = msWrap;

    // Aspirated / Fricative >= 25% toggle
    const aspToggle = document.createElement('button');
    aspToggle.type = 'button';
    aspToggle.className = 'lisao-lab-toggle-pill';
    const aspDot = document.createElement('span');
    aspDot.className = 'lisao-lab-toggle-dot';
    const aspToggleLabel = document.createTextNode(labT('aspFloor', undefined, this.lang));
    this.aspToggleLabelEl = aspToggleLabel;
    aspToggle.append(aspDot, aspToggleLabel);
    aspToggle.addEventListener('click', () => {
      this.minConsonantEnabled = !this.minConsonantEnabled;
      this.syncSettingsUI();
    });
    this.aspToggleEl = aspToggle;

    // Inter-character silence gap pills (defaults to 0 ms)
    const gapLabel = document.createElement('span');
    gapLabel.className = 'lisao-lab-cpu-label';
    gapLabel.textContent = labT('interCharGap', undefined, this.lang);
    this.gapLabelEl = gapLabel;

    const gapWrap = document.createElement('div');
    gapWrap.className = 'lisao-lab-ms-group';
    gapWrap.setAttribute('role', 'group');
    gapWrap.setAttribute('aria-label', labT('interCharGapAria', undefined, this.lang));
    for (const ms of INTER_CHAR_GAP_CHOICES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lisao-lab-ms-btn';
      btn.dataset.gapMs = String(ms);
      btn.textContent = `${ms}ms`;
      btn.addEventListener('click', () => {
        this.interCharGapMs = ms;
        this.syncSettingsUI();
      });
      gapWrap.appendChild(btn);
    }
    this.gapWrapEl = gapWrap;

    // CPU Concurrency Control
    const cpuBox = document.createElement('div');
    cpuBox.className = 'lisao-lab-cpu-box';
    const cpuLabel = document.createElement('span');
    cpuLabel.className = 'lisao-lab-cpu-label';
    this.cpuLabelEl = cpuLabel;

    const cpuSlider = document.createElement('input');
    cpuSlider.type = 'range';
    cpuSlider.className = 'lisao-lab-cpu-slider';
    cpuSlider.min = '25';
    cpuSlider.max = '90';
    cpuSlider.step = '5';
    cpuSlider.value = String(this.cpuPct);
    cpuSlider.setAttribute('aria-label', labT('cpuAria', undefined, this.lang));
    cpuSlider.addEventListener('input', () => {
      this.cpuPct = Number(cpuSlider.value) || 80;
      this.syncSettingsUI();
    });
    this.cpuSliderEl = cpuSlider;
    cpuBox.append(cpuLabel, cpuSlider);

    row.append(voiceSeg, equalToggle, msWrap, aspToggle, gapLabel, gapWrap, cpuBox);
    return row;
  }

  private buildRow4PolyStrip(): HTMLElement {
    const strip = document.createElement('div');
    strip.className = 'lisao-lab-poly-strip';
    this.polyStripEl = strip;
    this.renderFocusPolyphoneStrip();
    return strip;
  }

  private buildRow5SelectorBar(): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'lisao-lab-selector-bar';

    const summaryLine = document.createElement('div');
    summaryLine.className = 'lisao-lab-summary-line';

    const summaryText = document.createElement('div');
    summaryText.className = 'lisao-lab-summary-text';
    summaryText.textContent = labT('summaryInitial', undefined, this.lang);
    this.summaryTextEl = summaryText;

    const batchChips = document.createElement('div');
    batchChips.className = 'lisao-lab-batch-chips';

    const mkBatchBtn = (label: string, onClick: () => void, extraClass = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `lisao-lab-btn is-sm${extraClass ? ` ${extraClass}` : ''}`;
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };

    const btnAllHist = mkBatchBtn(labT('batchAllHist', undefined, this.lang), () => this.selectAllHistorical());
    const btnTop12 = mkBatchBtn(labT('batchTop12', undefined, this.lang), () => this.selectCuratedDialects(12), 'is-gold');
    const btnSelectFiltered = mkBatchBtn(labT('batchSelectFiltered', undefined, this.lang), () => this.selectAllCurrentlyFiltered());
    const btnClear = mkBatchBtn(labT('batchClear', undefined, this.lang), () => this.clearSelection());
    this.batchAllHistBtnEl = btnAllHist;
    this.batchTop12BtnEl = btnTop12;
    this.batchSelectFilteredBtnEl = btnSelectFiltered;
    this.batchClearBtnEl = btnClear;

    const selBadge = document.createElement('span');
    selBadge.className = 'lisao-lab-selected-badge';
    selBadge.textContent = labT('selectedBadge', { n: 0 }, this.lang);
    this.selectedBadgeEl = selBadge;

    batchChips.append(btnAllHist, btnTop12, btnSelectFiltered, btnClear, selBadge);
    summaryLine.append(summaryText, batchChips);

    const filterLine = document.createElement('div');
    filterLine.className = 'lisao-lab-filter-line';

    const kindTabs = document.createElement('div');
    kindTabs.className = 'lisao-lab-kind-tabs';
    this.kindTabEls.clear();
    const kinds: Array<{ key: 'all' | 'historical' | 'dialect'; label: string }> = [
      { key: 'all', label: labT('kindAll', undefined, this.lang) },
      { key: 'historical', label: labT('kindHist', undefined, this.lang) },
      { key: 'dialect', label: labT('kindDia', undefined, this.lang) },
    ];
    for (const k of kinds) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `lisao-lab-kind-tab${k.key === this.filterKind ? ' is-active' : ''}`;
      tab.dataset.kind = k.key;
      tab.textContent = k.label;
      tab.addEventListener('click', () => {
        this.filterKind = k.key;
        this.filterPartition = 'all';
        this.listDisplayLimit = LIST_PAGE_SIZE;
        for (const el of kindTabs.querySelectorAll('.lisao-lab-kind-tab')) {
          el.classList.toggle('is-active', (el as HTMLElement).dataset.kind === k.key);
        }
        this.renderVarietySelector();
      });
      this.kindTabEls.set(k.key, tab);
      kindTabs.appendChild(tab);
    }

    const provBtn = document.createElement('button');
    provBtn.type = 'button';
    provBtn.className = 'lisao-lab-btn is-sm';
    provBtn.textContent = labT('allProvinces', undefined, this.lang);
    provBtn.addEventListener('click', () => {
      this.provincePanelOpen = !this.provincePanelOpen;
      if (this.provPanelEl) this.provPanelEl.hidden = !this.provincePanelOpen;
    });
    this.provBtnEl = provBtn;

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'lisao-lab-search';
    search.placeholder = labT('searchPlaceholder', undefined, this.lang);
    search.autocomplete = 'off';
    search.addEventListener('input', () => {
      this.filterSearch = search.value.trim();
      this.listDisplayLimit = LIST_PAGE_SIZE;
      this.renderVarietySelector();
    });
    this.searchInputEl = search;

    filterLine.append(kindTabs, provBtn, search);

    const provPanel = document.createElement('div');
    provPanel.className = 'lisao-lab-prov-panel';
    provPanel.hidden = true;
    this.provPanelEl = provPanel;

    bar.append(summaryLine, filterLine, provPanel);
    return bar;
  }

  private buildRow6Footer(): HTMLElement {
    const footer = document.createElement('footer');
    footer.className = 'lisao-lab-footer';

    const progWrap = document.createElement('div');
    progWrap.className = 'lisao-lab-prog-wrap';
    progWrap.hidden = true;

    const track = document.createElement('div');
    track.className = 'lisao-lab-prog-track';
    const fill = document.createElement('div');
    fill.className = 'lisao-lab-prog-fill';
    track.appendChild(fill);

    const textRow = document.createElement('div');
    textRow.className = 'lisao-lab-prog-text';
    const leftText = document.createElement('span');
    const rightText = document.createElement('span');
    rightText.style.fontFamily = 'var(--font-mono, monospace)';
    textRow.append(leftText, rightText);

    progWrap.append(track, textRow);
    this.progWrapEl = progWrap;
    this.progFillEl = fill;
    this.progTextLeftEl = leftText;
    this.progTextRightEl = rightText;

    const controls = document.createElement('div');
    controls.className = 'lisao-lab-footer-controls';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'lisao-lab-footer-group';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'lisao-lab-btn is-primary';
    startBtn.textContent = labT('startBatch', { n: 0 }, this.lang);
    startBtn.addEventListener('click', () => {
      void this.handleStartBatch();
    });
    this.startBtnEl = startBtn;

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'lisao-lab-btn is-gold';
    pauseBtn.textContent = labT('btnPause', undefined, this.lang);
    pauseBtn.hidden = true;
    pauseBtn.addEventListener('click', () => {
      if (this.engine.isPaused) this.resumeBatch();
      else this.pauseBatch();
    });
    this.pauseBtnEl = pauseBtn;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'lisao-lab-btn is-danger';
    cancelBtn.textContent = labT('btnCancel', undefined, this.lang);
    cancelBtn.hidden = true;
    cancelBtn.addEventListener('click', () => this.cancelBatch());
    this.cancelBtnEl = cancelBtn;

    leftGroup.append(startBtn, pauseBtn, cancelBtn);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'lisao-lab-footer-group';

    const streamBtn = document.createElement('button');
    streamBtn.type = 'button';
    streamBtn.className = 'lisao-lab-btn is-cyan';
    streamBtn.hidden = true;
    streamBtn.addEventListener('click', () => this.enterStageStreaming(0, true));
    this.streamPlayBtnEl = streamBtn;

    rightGroup.append(streamBtn);
    controls.append(leftGroup, rightGroup);
    footer.append(progWrap, controls);
    return footer;
  }

  private buildMiniPill(): HTMLDivElement {
    const pill = document.createElement('div');
    pill.className = 'lisao-lab-mini-pill';
    pill.hidden = true;

    const dot = document.createElement('span');
    dot.className = 'lisao-lab-mini-dot';
    this.miniDotEl = dot;

    const text = document.createElement('span');
    text.className = 'lisao-lab-mini-text';
    this.miniTextEl = text;

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'lisao-lab-btn is-sm is-gold';
    openBtn.textContent = labT('miniOpenLab', undefined, this.lang);
    openBtn.addEventListener('click', () => this.openCustomPanel());
    this.miniOpenBtnEl = openBtn;

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'lisao-lab-btn is-sm';
    pauseBtn.textContent = labT('btnPause', undefined, this.lang);
    pauseBtn.hidden = true;
    pauseBtn.addEventListener('click', () => {
      if (this.engine.isPaused) this.resumeBatch();
      else this.pauseBatch();
    });
    this.miniPauseBtnEl = pauseBtn;

    const wavBtn = document.createElement('button');
    wavBtn.type = 'button';
    wavBtn.className = 'lisao-lab-btn is-sm is-cyan';
    wavBtn.textContent = labT('miniDownloadWav', undefined, this.lang);
    wavBtn.hidden = true;
    wavBtn.addEventListener('click', () => {
      const idx = this.hostApi.getActiveCustomIndex?.() ?? 0;
      this.downloadItemWav(idx);
    });
    this.miniWavBtnEl = wavBtn;

    const presetBtn = document.createElement('button');
    presetBtn.type = 'button';
    presetBtn.className = 'lisao-lab-btn is-sm';
    presetBtn.textContent = labT('miniBackPreset', undefined, this.lang);
    presetBtn.hidden = true;
    presetBtn.addEventListener('click', () => this.setMode('preset'));
    this.miniPresetBtnEl = presetBtn;

    pill.append(dot, text, openBtn, pauseBtn, wavBtn, presetBtn);
    this.miniPillEl = pill;
    return pill;
  }

  /* ── Data Operations (Screening, Local APK, Polyphone Overrides) ─────── */

  private updateCharCounter(): void {
    if (!this.charCounterEl) return;
    const han = this.currentSentence.hanChars.length;
    const punct = this.currentSentence.tokens.filter((t) => t.type === 'punct').length;
    this.charCounterEl.textContent = punct > 0
      ? labT('charCounterPunct', { han, punct }, this.lang)
      : labT('charCounter', { han }, this.lang);
  }

  private async runScreening(rawText: string): Promise<void> {
    this.sentenceInputText = rawText;
    this.currentSentence = parseCustomSentence(rawText);
    this.updateCharCounter();
    this.closePopover();

    if (this.currentSentence.hanChars.length === 0) {
      if (this.summaryTextEl) {
        this.summaryTextEl.textContent = labT('summaryNeedHan', undefined, this.lang);
      }
      return;
    }

    this.isScreening = true;
    if (this.screenBtnEl) this.screenBtnEl.disabled = true;
    if (this.summaryTextEl) {
      this.summaryTextEl.textContent = labT('summaryScreening', undefined, this.lang);
    }

    try {
      const summary = await this.hub.screenSentence(rawText, (msg) => {
        if (this.summaryTextEl) this.summaryTextEl.textContent = msg;
      });
      this.summary = summary;
      this.currentSentence = summary.sentence;
      this.overridesByVariety.clear();
      this.expandedInlinePolyIds.clear();
      this.itemStates.clear();
      this.itemErrors.clear();

      // Retain still-qualifying selections, or auto-pick a sensible starter set if empty.
      const validIds = new Set(summary.items.map((it) => it.id));
      for (const id of Array.from(this.selectedIds)) {
        if (!validIds.has(id)) this.selectedIds.delete(id);
      }
      if (this.selectedIds.size === 0 && summary.items.length > 0) {
        // Default select 6 diverse starter items (2 historical + 4 representative dialects) for 1-click trial.
        const starters = this.pickStarterVarieties(summary.items);
        for (const id of starters) this.selectedIds.add(id);
      }
      if (!validIds.has(this.focusedVarietyId)) {
        const withPoly = summary.items.find((it) => countPolyphones(it) > 0);
        this.focusedVarietyId = withPoly?.id ?? summary.items[0]?.id ?? '';
      }

      this.listDisplayLimit = LIST_PAGE_SIZE;
      this.renderProvincePanel();
      this.renderVarietySelector();
      this.renderFocusPolyphoneStrip();
      this.syncSettingsUI();
      this.syncFooterUI();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (this.summaryTextEl) {
        this.summaryTextEl.textContent = labT('summaryScreenFail', { msg }, this.lang);
      }
    } finally {
      this.isScreening = false;
      if (this.screenBtnEl) this.screenBtnEl.disabled = false;
    }
  }

  private pickStarterVarieties(items: readonly CustomVarietyMatch[]): string[] {
    const out: string[] = [];
    const hist = items.filter((it) => it.kind === 'historical');
    const dia = items.filter((it) => it.kind === 'dialect');
    const pushIf = (v?: CustomVarietyMatch) => {
      if (v && !out.includes(v.id)) out.push(v.id);
    };
    pushIf(hist.find((it) => /郑张|上古/u.test(`${it.title} ${it.subtitle}`)) ?? hist[0]);
    pushIf(hist.find((it) => /广韵|切韵|中古/u.test(`${it.title} ${it.subtitle}`)) ?? hist[1]);
    for (const pat of CURATED_DIALECT_TIERS.slice(0, 4)) {
      pushIf(dia.find((it) => pat.test(`${it.title} ${it.subtitle}`)));
    }
    if (out.length === 0 && items[0]) out.push(items[0].id);
    return out;
  }

  private async handleDroppedFile(file: File): Promise<void> {
    if (this.dropBrowseBtnEl) this.dropBrowseBtnEl.disabled = true;
    if (this.dropProgressWrapEl) this.dropProgressWrapEl.hidden = false;
    if (this.dropProgressFillEl) this.dropProgressFillEl.style.width = '4%';
    if (this.dropTextEl) {
      this.dropTextEl.textContent = labT('dropParsing', { fileName: file.name }, this.lang);
    }

    try {
      const state = await this.hub.loadLocalMcpDictFile(file, (p: OpenLocalMcpDictProgress) => {
        const pct = Math.max(4, Math.min(100, Math.round(p.fraction * 100)));
        if (this.dropProgressFillEl) {
          this.dropProgressFillEl.style.width = `${pct}%`;
        }
        if (this.dropTextEl) {
          this.dropTextEl.textContent = labT('dropProgressFmt', { message: p.message, pct }, this.lang);
        }
      });
      this.syncDropzoneUI(state);
      await this.runScreening(this.textInputEl?.value ?? this.sentenceInputText);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.syncDropzoneUI(this.hub.getMcpDictState());
      if (this.dropTextEl) {
        this.dropTextEl.textContent = labT('dropParseFail', { msg }, this.lang);
      }
    } finally {
      if (this.dropBrowseBtnEl) this.dropBrowseBtnEl.disabled = false;
      if (this.dropProgressWrapEl) this.dropProgressWrapEl.hidden = true;
    }
  }

  private async handleUnloadMcpDict(): Promise<void> {
    await this.hub.unloadLocalMcpDict();
    this.syncDropzoneUI(this.hub.getMcpDictState());
    await this.runScreening(this.textInputEl?.value ?? this.sentenceInputText);
  }

  private syncDropzoneUI(state: LocalMcpDictState): void {
    if (!this.dropzoneEl || !this.dropTextEl || !this.dropUnloadBtnEl || !this.dropBrowseBtnEl) return;
    this.dropzoneEl.classList.toggle('is-loaded', state.loaded);
    if (state.loaded) {
      this.dropTextEl.textContent = '';
      const main = document.createTextNode(
        labT('dropLoadedMain', {
          fileName: state.fileName,
          count: state.totalVarieties.toLocaleString(),
        }, this.lang),
      );
      const sub = document.createElement('span');
      sub.className = 'lisao-lab-drop-sub';
      sub.textContent = labT(state.cachedInOpfs ? 'dropLoadedOpfs' : 'dropLoadedMem', undefined, this.lang);
      this.dropTextEl.append(main, sub);
      this.dropBrowseBtnEl.textContent = labT('dropChange', undefined, this.lang);
      this.dropUnloadBtnEl.hidden = false;
    } else {
      this.dropTextEl.textContent = '';
      const main = document.createTextNode(labT('dropIdleMain', undefined, this.lang));
      const sub = document.createElement('span');
      sub.className = 'lisao-lab-drop-sub';
      sub.textContent = labT('dropIdleSub', undefined, this.lang);
      this.dropTextEl.append(main, sub);
      this.dropBrowseBtnEl.textContent = labT('dropBrowse', undefined, this.lang);
      this.dropUnloadBtnEl.hidden = true;
    }
  }

  private getEffectiveVariety(id: string): CustomVarietyMatch | null {
    const base = this.summary?.items.find((it) => it.id === id);
    if (!base) return null;
    return applyCandidateOverrides(base, this.overridesByVariety.get(id));
  }

  private getAllEffectiveItems(): CustomVarietyMatch[] {
    if (!this.summary) return [];
    return this.summary.items.map((it) => applyCandidateOverrides(it, this.overridesByVariety.get(it.id)));
  }

  private getFilteredVarieties(): CustomVarietyMatch[] {
    const all = this.getAllEffectiveItems();
    const q = this.filterSearch.toLowerCase();
    return all.filter((it) => {
      if (this.filterKind !== 'all' && it.kind !== this.filterKind) return false;
      if (this.filterProvince !== 'all' && it.province !== this.filterProvince) return false;
      if (this.filterPartition !== 'all' && groupKeyOf(it) !== this.filterPartition) return false;
      if (q) {
        const locPart = localizeLabPartition(it.partition, this.lang);
        const locProv = localizeLabProvince(it.province, this.lang);
        const hay = `${it.title} ${it.subtitle} ${it.partition} ${locPart} ${it.subPartition} ${it.province} ${locProv} ${it.seal} ${it.previewIpa}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /* ── Selection Shortcuts ─────────────────────────────────────────────── */

  private selectAllHistorical(): void {
    if (!this.summary) return;
    for (const it of this.summary.items) {
      if (it.kind === 'historical') this.selectedIds.add(it.id);
    }
    this.syncSelectionCounters();
    this.renderVarietyList();
  }

  private selectCuratedDialects(limit: number): void {
    if (!this.summary) return;
    const dialects = this.summary.items.filter((it) => it.kind === 'dialect');
    const picked = new Set<string>();
    for (const pat of CURATED_DIALECT_TIERS) {
      if (picked.size >= limit) break;
      const hit = dialects.find((it) => !picked.has(it.id) && pat.test(`${it.title} ${it.subtitle} ${it.partition}`));
      if (hit) picked.add(hit.id);
    }
    if (picked.size < limit) {
      const coveredPartitions = new Set(
        dialects.filter((d) => picked.has(d.id)).map((d) => d.partition),
      );
      for (const d of dialects) {
        if (picked.size >= limit) break;
        if (!picked.has(d.id) && !coveredPartitions.has(d.partition)) {
          picked.add(d.id);
          coveredPartitions.add(d.partition);
        }
      }
      for (const d of dialects) {
        if (picked.size >= limit) break;
        if (!picked.has(d.id)) picked.add(d.id);
      }
    }
    for (const id of picked) this.selectedIds.add(id);
    this.syncSelectionCounters();
    this.renderVarietyList();
  }

  private selectAllCurrentlyFiltered(): void {
    for (const it of this.getFilteredVarieties()) {
      this.selectedIds.add(it.id);
    }
    this.syncSelectionCounters();
    this.renderVarietyList();
  }

  private clearSelection(): void {
    this.selectedIds.clear();
    this.syncSelectionCounters();
    this.renderVarietyList();
  }

  /* ── Polyphone Popover & Strips ──────────────────────────────────────── */

  private createCharPill(
    variety: CustomVarietyMatch,
    syl: ScreenedSyllableReading,
    hanIdx: number,
  ): HTMLButtonElement {
    const isPoly = syl.candidates.length > 1;
    const overrideMap = this.overridesByVariety.get(variety.id);
    const selectedCandIdx = overrideMap?.get(hanIdx) ?? 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lisao-lab-char-pill${isPoly ? ' is-poly' : ''}${selectedCandIdx > 0 ? ' is-overridden' : ''}`;
    btn.title = isPoly
      ? labT('polyPillMultiTitle', { char: syl.char, count: syl.candidates.length }, this.lang)
      : labT('polyPillSingleTitle', { char: syl.char, ipa: syl.displayIpa }, this.lang);

    const hanSpan = document.createElement('span');
    hanSpan.className = 'lisao-lab-char-han';
    hanSpan.textContent = syl.char;

    const ipaSpan = document.createElement('span');
    ipaSpan.className = 'lisao-lab-char-ipa';
    ipaSpan.textContent = `[${syl.displayIpa}]`;

    btn.append(hanSpan, ipaSpan);
    if (isPoly) {
      const dot = document.createElement('span');
      dot.className = 'lisao-lab-poly-dot';
      btn.appendChild(dot);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPolyphonePopover(variety, syl, hanIdx, btn);
      });
    }
    return btn;
  }

  private renderFocusPolyphoneStrip(): void {
    if (!this.polyStripEl) return;
    const variety = this.focusedVarietyId ? this.getEffectiveVariety(this.focusedVarietyId) : null;
    if (!variety) {
      this.polyStripEl.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'lisao-lab-poly-hint';
      empty.textContent = labT('polyEmptyHint', undefined, this.lang);
      this.polyStripEl.appendChild(empty);
      return;
    }

    const polyCount = countPolyphones(variety);
    const head = document.createElement('div');
    head.className = 'lisao-lab-poly-head';

    const title = document.createElement('span');
    title.className = 'lisao-lab-poly-title';
    title.textContent = labT('polyFocusTitle', { title: variety.title, subtitle: variety.subtitle }, this.lang);

    const hint = document.createElement('span');
    hint.className = 'lisao-lab-poly-hint';
    hint.textContent = polyCount > 0
      ? labT('polyFocusMulti', { count: polyCount }, this.lang)
      : labT('polyFocusSingle', undefined, this.lang);
    head.append(title, hint);

    const pills = document.createElement('div');
    pills.className = 'lisao-lab-poly-pills';
    variety.syllables.forEach((syl, idx) => {
      pills.appendChild(this.createCharPill(variety, syl, idx));
    });

    this.polyStripEl.replaceChildren(head, pills);
  }

  private openPolyphonePopover(
    variety: CustomVarietyMatch,
    syl: ScreenedSyllableReading,
    hanIdx: number,
    anchor: HTMLElement,
  ): void {
    this.closePopover();
    const pop = document.createElement('div');
    pop.className = 'lisao-lab-popover';
    pop.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.closePopover();
    });

    const hdr = document.createElement('div');
    hdr.className = 'lisao-lab-popover-hdr';
    const hdrTitle = document.createElement('span');
    hdrTitle.textContent = labT('polyPopHeader', {
      title: variety.title,
      char: syl.char,
      count: syl.candidates.length,
    }, this.lang);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lisao-lab-btn is-sm';
    closeBtn.textContent = labT('polyPopClose', undefined, this.lang);
    closeBtn.addEventListener('click', () => this.closePopover());
    hdr.append(hdrTitle, closeBtn);
    pop.appendChild(hdr);

    const currentIdx = this.overridesByVariety.get(variety.id)?.get(hanIdx) ?? 0;

    syl.candidates.forEach((rawCand, candIdx) => {
      const cand = rawCand as FlexibleCandidate;
      const cDisplay = candidateDisplayIpa(cand);
      const cSynth = candidateSynthIpa(cand);
      const isSelected = candIdx === currentIdx;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lisao-lab-cand-btn${isSelected ? ' is-selected' : ''}`;

      const ipaLine = document.createElement('div');
      ipaLine.className = 'lisao-lab-cand-ipa-line';

      const dispSpan = document.createElement('span');
      dispSpan.className = 'lisao-lab-cand-display';
      dispSpan.textContent = `[${cDisplay}]`;
      ipaLine.appendChild(dispSpan);

      if (cSynth && cSynth !== cDisplay) {
        const synthSpan = document.createElement('span');
        synthSpan.className = 'lisao-lab-cand-synth';
        synthSpan.textContent = `→ [${cSynth}]`;
        ipaLine.appendChild(synthSpan);
      }

      if (cand.variantTag) {
        const tag = document.createElement('span');
        tag.className = 'lisao-lab-cand-tag';
        tag.textContent = cand.variantTag;
        ipaLine.appendChild(tag);
      }

      if (cand.toneLevels) {
        const tone = document.createElement('span');
        tone.className = 'lisao-lab-src-pill';
        tone.textContent = labT('polyPopTone', { val: cand.toneLevels }, this.lang);
        ipaLine.appendChild(tone);
      }

      btn.appendChild(ipaLine);

      if (cand.note) {
        const note = document.createElement('div');
        note.className = 'lisao-lab-cand-note';
        note.textContent = cand.note;
        btn.appendChild(note);
      }

      btn.addEventListener('click', () => {
        let map = this.overridesByVariety.get(variety.id);
        if (!map) {
          map = new Map<number, number>();
          this.overridesByVariety.set(variety.id, map);
        }
        map.set(hanIdx, candIdx);
        if (this.itemStates.get(variety.id) === 'ready') {
          this.itemStates.set(variety.id, 'stale');
        }
        this.closePopover();
        this.renderFocusPolyphoneStrip();
        this.renderVarietyList();
      });

      pop.appendChild(btn);
    });

    (this.mountParent ?? document.body).appendChild(pop);
    this.popoverEl = pop;

    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const margin = 10;
    const left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, rect.left));
    const belowTop = rect.bottom + 6;
    const top =
      belowTop + popRect.height <= window.innerHeight - margin
        ? belowTop
        : Math.max(margin, rect.top - popRect.height - 6);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  private closePopover(): void {
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
  }

  /* ── Selector Rendering (Province Panel, Partition Rail, Checkbox List) ─ */

  private renderProvincePanel(): void {
    if (!this.provPanelEl || !this.provBtnEl) return;
    const items = this.summary?.items ?? [];
    const counts = new Map<string, number>();
    for (const it of items) {
      if (it.kind === 'dialect' && it.province) {
        counts.set(it.province, (counts.get(it.province) ?? 0) + 1);
      }
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);

    const frag = document.createDocumentFragment();
    this.provBtnEl.textContent =
      this.filterProvince === 'all'
        ? labT('allProvinces', undefined, this.lang)
        : labT('provinceSelected', { prov: localizeLabProvince(this.filterProvince, this.lang) }, this.lang);
    this.provBtnEl.classList.toggle('is-gold', this.filterProvince !== 'all');

    const mkChip = (prov: string, label: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `prov-chip${this.filterProvince === prov ? ' is-active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        this.filterProvince = prov;
        this.provincePanelOpen = false;
        if (this.provPanelEl) this.provPanelEl.hidden = true;
        if (this.provBtnEl) {
          this.provBtnEl.textContent =
            prov === 'all'
              ? labT('allProvinces', undefined, this.lang)
              : labT('provinceSelected', { prov: localizeLabProvince(prov, this.lang) }, this.lang);
          this.provBtnEl.classList.toggle('is-gold', prov !== 'all');
        }
        this.listDisplayLimit = LIST_PAGE_SIZE;
        this.renderProvincePanel();
        this.renderVarietySelector();
      });
      return b;
    };
    frag.appendChild(mkChip('all', labT('allProvincesCount', { n: items.length }, this.lang)));
    for (const [prov, cnt] of sorted) {
      frag.appendChild(mkChip(prov, `${localizeLabProvince(prov, this.lang)} (${cnt})`));
    }
    this.provPanelEl.replaceChildren(frag);
  }

  private renderVarietySelector(): void {
    this.renderSummaryLine();
    this.renderPartitionRail();
    this.renderVarietyList();
    this.syncSelectionCounters();
  }

  private renderSummaryLine(): void {
    if (!this.summaryTextEl) return;
    if (!this.summary) {
      this.summaryTextEl.textContent = labT('summaryPrompt', undefined, this.lang);
      return;
    }
    const s = this.summary;
    this.summaryTextEl.textContent = '';
    const appendStrong = (val: number) => {
      const strong = document.createElement('strong');
      strong.textContent = String(val);
      this.summaryTextEl!.appendChild(strong);
    };
    this.summaryTextEl.append(labT('summaryPrefix', undefined, this.lang));
    appendStrong(s.historicalCount);
    this.summaryTextEl.append(labT('summaryHistUnit', undefined, this.lang));
    appendStrong(s.dialectCount);
    this.summaryTextEl.append(labT('summaryDiaUnit', undefined, this.lang));
    appendStrong(s.excludedMissingCharOrTone);
    this.summaryTextEl.append(labT('summaryExclMissing', undefined, this.lang));
    appendStrong(s.excludedNonPulmonic);
    this.summaryTextEl.append(labT('summaryExclNonPulm', undefined, this.lang));
  }

  private renderPartitionRail(): void {
    if (!this.railEl) return;
    const all = this.getAllEffectiveItems();
    const q = this.filterSearch.toLowerCase();
    const base = all.filter((it) => {
      if (this.filterKind !== 'all' && it.kind !== this.filterKind) return false;
      if (this.filterProvince !== 'all' && it.province !== this.filterProvince) return false;
      if (q) {
        const locPart = localizeLabPartition(it.partition, this.lang);
        const locProv = localizeLabProvince(it.province, this.lang);
        const hay = `${it.title} ${it.subtitle} ${it.partition} ${locPart} ${it.subPartition} ${it.province} ${locProv} ${it.seal} ${it.previewIpa}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const counts = new Map<string, number>();
    const groupMeta = new Map<string, { key: string; label: string; kind: 'historical' | 'dialect' }>();
    for (const it of all) {
      const key = groupKeyOf(it);
      if (!groupMeta.has(key)) {
        groupMeta.set(key, { key, label: it.partition || (it.kind === 'historical' ? '历史拟音' : '其他'), kind: it.kind });
      }
    }
    for (const it of base) {
      const key = groupKeyOf(it);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const frag = document.createDocumentFragment();
    const mkBtn = (key: string, label: string, cnt: number) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `rail-btn${this.filterPartition === key ? ' is-active' : ''}${cnt === 0 ? ' is-empty' : ''}`;
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const cntEl = document.createElement('span');
      cntEl.className = 'rail-cnt';
      cntEl.textContent = String(cnt);
      b.append(lbl, cntEl);
      b.addEventListener('click', () => {
        this.filterPartition = key;
        this.listDisplayLimit = LIST_PAGE_SIZE;
        this.renderPartitionRail();
        this.renderVarietyList();
      });
      return b;
    };

    frag.appendChild(mkBtn('all', labT('railAll', undefined, this.lang), base.length));

    const ordered = Array.from(groupMeta.values());
    const sections = [
      { id: 'historical', title: labT('secHist', undefined, this.lang), list: ordered.filter((g) => g.kind === 'historical') },
      { id: 'mandarin', title: labT('secMandarin', undefined, this.lang), list: ordered.filter((g) => g.kind === 'dialect' && MANDARIN_PARTITIONS.has(g.label)) },
      { id: 'south', title: labT('secSouth', undefined, this.lang), list: ordered.filter((g) => g.kind === 'dialect' && !MANDARIN_PARTITIONS.has(g.label)) },
    ];
    for (const sec of sections) {
      if (this.filterKind === 'historical' && sec.id !== 'historical') continue;
      if (this.filterKind === 'dialect' && sec.id === 'historical') continue;
      if (sec.list.length === 0) continue;
      const hdr = document.createElement('div');
      hdr.className = 'rail-section-label';
      hdr.textContent = sec.title;
      frag.appendChild(hdr);
      for (const g of sec.list) {
        frag.appendChild(mkBtn(g.key, localizeLabPartition(g.label, this.lang), counts.get(g.key) ?? 0));
      }
    }

    this.railEl.replaceChildren(frag);
  }

  private renderVarietyList(): void {
    if (!this.listEl) return;
    const filtered = this.getFilteredVarieties();
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lisao-lab-empty';
      empty.textContent = this.summary
        ? labT('listEmptyFiltered', undefined, this.lang)
        : labT('listEmptyLoading', undefined, this.lang);
      this.listEl.replaceChildren(empty);
      return;
    }

    const visible = filtered.slice(0, this.listDisplayLimit);
    const frag = document.createDocumentFragment();

    for (const item of visible) {
      const checked = this.selectedIds.has(item.id);
      const focused = this.focusedVarietyId === item.id;
      const polyCount = countPolyphones(item);
      const st = this.itemStates.get(item.id) ?? (this.readyMap.has(item.id) ? 'ready' : 'pending');

      const wrap = document.createElement('div');
      wrap.className = `lisao-lab-row-wrap${checked ? ' is-checked' : ''}${focused ? ' is-focused' : ''}`;

      const row = document.createElement('div');
      row.className = 'lisao-lab-row';
      row.addEventListener('click', () => {
        this.focusedVarietyId = item.id;
        this.renderFocusPolyphoneStrip();
        this.renderVarietyList();
      });

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'lisao-lab-checkbox';
      cb.checked = checked;
      cb.setAttribute('aria-label', labT('checkboxAria', { title: item.title }, this.lang));
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        if (cb.checked) this.selectedIds.add(item.id);
        else this.selectedIds.delete(item.id);
        this.focusedVarietyId = item.id;
        this.syncSelectionCounters();
        this.renderFocusPolyphoneStrip();
        this.renderVarietyList();
      });

      const meta = document.createElement('div');
      meta.className = 'lisao-lab-row-meta';

      const top = document.createElement('div');
      top.className = 'lisao-lab-row-top';

      const name = document.createElement('span');
      name.className = 'lisao-lab-row-name';
      name.textContent = item.kind === 'historical' ? item.subtitle : item.title;

      const sub = document.createElement('span');
      sub.className = 'lisao-lab-row-sub';
      sub.textContent = item.kind === 'historical'
        ? localizeLabPartition(item.partition, this.lang)
        : [
            localizeLabPartition(item.partition, this.lang),
            localizeLabProvince(item.province, this.lang),
            item.subPartition,
          ].filter(Boolean).join(' · ');

      const srcPill = document.createElement('span');
      srcPill.className = `lisao-lab-src-pill${item.source === 'mcpdict' ? ' is-mcp' : ''}`;
      srcPill.textContent = labT(item.source === 'mcpdict' ? 'srcMcp' : 'srcBuiltin', undefined, this.lang);

      top.append(name, sub, srcPill);
      if (item.isIsland) {
        const isl = document.createElement('span');
        isl.className = 'drawer-island-pill';
        isl.textContent = labT('islandPill', undefined, this.lang);
        top.appendChild(isl);
      }

      const ipa = document.createElement('div');
      ipa.className = 'lisao-lab-row-ipa';
      ipa.textContent = item.previewIpa;

      meta.append(top, ipa);

      const actions = document.createElement('div');
      actions.className = 'lisao-lab-row-actions';
      actions.addEventListener('click', (e) => e.stopPropagation());

      if (polyCount > 0) {
        const polyBtn = document.createElement('button');
        polyBtn.type = 'button';
        polyBtn.className = 'lisao-lab-btn is-sm is-gold';
        const expanded = this.expandedInlinePolyIds.has(item.id);
        polyBtn.textContent = expanded
          ? labT('polyHide', undefined, this.lang)
          : labT('polyShow', { count: polyCount }, this.lang);
        polyBtn.addEventListener('click', () => {
          if (this.expandedInlinePolyIds.has(item.id)) this.expandedInlinePolyIds.delete(item.id);
          else this.expandedInlinePolyIds.add(item.id);
          this.focusedVarietyId = item.id;
          this.renderFocusPolyphoneStrip();
          this.renderVarietyList();
        });
        actions.appendChild(polyBtn);
      }

      const statusPill = document.createElement('span');
      statusPill.className = `lisao-lab-status-pill is-${st}`;
      statusPill.textContent =
        st === 'ready' ? labT('statusReady', undefined, this.lang)
        : st === 'running' ? labT('statusRunning', undefined, this.lang)
        : st === 'stale' ? labT('statusStale', undefined, this.lang)
        : st === 'error' ? labT('statusError', undefined, this.lang)
        : labT('statusPending', undefined, this.lang);
      if (st === 'error') {
        statusPill.title = this.itemErrors.get(item.id) ?? labT('statusErrorDefault', undefined, this.lang);
      }
      actions.appendChild(statusPill);

      if (this.readyMap.has(item.id)) {
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'lisao-lab-btn is-sm is-primary';
        playBtn.textContent = labT('btnAudition', undefined, this.lang);
        playBtn.addEventListener('click', () => {
          const ordered = this.buildOrderedPlaylist();
          const idx = Math.max(0, ordered.findIndex((p) => p.id === item.id));
          this.enterStageStreaming(idx, true);
        });

        const wavBtn = document.createElement('button');
        wavBtn.type = 'button';
        wavBtn.className = 'lisao-lab-btn is-sm is-cyan';
        wavBtn.textContent = labT('btnDownloadWav', undefined, this.lang);
        wavBtn.addEventListener('click', () => this.downloadItemWav(item.id));
        actions.append(playBtn, wavBtn);
      }

      row.append(cb, meta, actions);
      wrap.appendChild(row);

      if (polyCount > 0 && this.expandedInlinePolyIds.has(item.id)) {
        const inlineStrip = document.createElement('div');
        inlineStrip.className = 'lisao-lab-inline-poly';
        item.syllables.forEach((syl, idx) => {
          inlineStrip.appendChild(this.createCharPill(item, syl, idx));
        });
        wrap.appendChild(inlineStrip);
      }

      frag.appendChild(wrap);
    }

    if (filtered.length > visible.length) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'lisao-lab-btn lisao-lab-load-more';
      moreBtn.textContent = labT('btnLoadMore', { shown: visible.length, total: filtered.length }, this.lang);
      moreBtn.addEventListener('click', () => {
        this.listDisplayLimit += LIST_PAGE_SIZE;
        this.renderVarietyList();
      });
      frag.appendChild(moreBtn);
    }

    this.listEl.replaceChildren(frag);
  }

  /* ── Settings, Footer & Mini Pill Sync ───────────────────────────────── */

  private syncSettingsUI(): void {
    this.voiceMaleBtnEl?.classList.toggle('is-active', this.voice === 'male');
    this.voiceFemaleBtnEl?.classList.toggle('is-active', this.voice === 'female');
    this.equalToggleEl?.classList.toggle('is-active', this.equalEnabled);
    this.aspToggleEl?.classList.toggle('is-active', this.minConsonantEnabled);

    if (this.equalMsWrapEl) {
      this.equalMsWrapEl.style.opacity = this.equalEnabled ? '1' : '0.42';
      for (const el of this.equalMsWrapEl.querySelectorAll('.lisao-lab-ms-btn')) {
        const btn = el as HTMLButtonElement;
        btn.classList.toggle('is-active', this.equalEnabled && Number(btn.dataset.ms) === this.equalMs);
      }
    }

    if (this.gapWrapEl) {
      for (const el of this.gapWrapEl.querySelectorAll('.lisao-lab-ms-btn')) {
        const btn = el as HTMLButtonElement;
        btn.classList.toggle('is-active', Number(btn.dataset.gapMs) === this.interCharGapMs);
      }
    }

    if (this.cpuSliderEl) this.cpuSliderEl.value = String(this.cpuPct);
    if (this.cpuLabelEl) {
      const plan = computeCpuWorkerPlan(this.cpuPct, Math.max(1, this.selectedIds.size || 8));
      const totalThreads = plan.vocoderWorkers * plan.threadsPerWorker;
      const modeDetail = plan.crossOriginIsolated
        ? labT('cpuModeIsolated', { workers: plan.vocoderWorkers, threads: plan.threadsPerWorker }, this.lang)
        : labT('cpuModeSingle', { workers: plan.vocoderWorkers }, this.lang);
      this.cpuLabelEl.textContent = labT('cpuLabel', {
        pct: this.cpuPct,
        totalThreads,
        cores: plan.logicalCores,
        detail: modeDetail,
      }, this.lang);
    }
  }

  private syncSelectionCounters(): void {
    const n = this.selectedIds.size;
    if (this.selectedBadgeEl) {
      this.selectedBadgeEl.textContent = labT('selectedBadge', { n }, this.lang);
    }
    this.syncSettingsUI();
    this.syncFooterUI();
  }

  private syncFooterUI(): void {
    const running = this.batchPhase === 'models' || this.batchPhase === 'warmup' || this.batchPhase === 'synthesizing';
    const paused = this.batchPhase === 'paused';
    const active = running || paused;
    const selCount = this.selectedIds.size;
    const readyCount = this.readyMap.size;

    if (this.startBtnEl) {
      this.startBtnEl.disabled = active || selCount === 0 || this.isScreening;
      this.startBtnEl.textContent = active
        ? labT('startBatchRunning', undefined, this.lang)
        : labT('startBatch', { n: selCount }, this.lang);
    }
    if (this.pauseBtnEl) {
      this.pauseBtnEl.hidden = !active;
      this.pauseBtnEl.textContent = labT(paused ? 'btnResume' : 'btnPause', undefined, this.lang);
    }
    if (this.cancelBtnEl) {
      this.cancelBtnEl.hidden = !active;
    }
    if (this.streamPlayBtnEl) {
      this.streamPlayBtnEl.hidden = readyCount === 0;
      this.streamPlayBtnEl.textContent = active
        ? labT('streamLive', { n: readyCount }, this.lang)
        : labT('streamDone', { n: readyCount }, this.lang);
    }
    if (this.modePresetBtnEl) {
      this.modePresetBtnEl.hidden = this.mode !== 'custom';
    }

    if (this.progWrapEl && this.progFillEl && this.progTextLeftEl && this.progTextRightEl) {
      const p = this.lastBatchProgress;
      const showProg = active || this.batchPhase === 'done' || this.batchPhase === 'cancelled' || this.batchPhase === 'error';
      this.progWrapEl.hidden = !showProg || !p;
      if (p && showProg) {
        let pct = 0;
        let leftMsg = '';
        let rightMsg = '';
        const plan = p.workerPlan;
        const threadCount = plan.vocoderWorkers * plan.threadsPerWorker;

        if (p.phase === 'models') {
          pct = Math.round((p.assetProgress?.overallFraction ?? 0.08) * 100);
          const assetLabel = p.assetProgress?.assetId ?? labT('progModelsDefault', undefined, this.lang);
          leftMsg = labT('progModels', { asset: assetLabel }, this.lang);
          rightMsg = `${pct}%`;
        } else if (p.phase === 'warmup') {
          pct = 15;
          leftMsg = labT('progWarmup', { workers: plan.vocoderWorkers }, this.lang);
          rightMsg = labT('progThreads', { n: threadCount }, this.lang);
        } else if (p.phase === 'synthesizing' || p.phase === 'paused') {
          pct = p.total > 0 ? Math.round(((p.done + p.failed) / p.total) * 100) : 0;
          const prefix = labT(p.phase === 'paused' ? 'progPausedPrefix' : 'progRunningPrefix', undefined, this.lang);
          const failTxt = p.failed > 0 ? labT('progFailedPart', { n: p.failed }, this.lang) : '';
          const curTxt = p.currentTitle ? labT('progCurrentPart', { title: p.currentTitle }, this.lang) : '';
          leftMsg = labT('progSynthLeft', {
            prefix,
            done: p.done,
            total: p.total,
            failed: failTxt,
            current: curTxt,
          }, this.lang);
          rightMsg = labT('progSynthRight', {
            rate: p.itemsPerMin,
            eta: formatEta(p.etaSec, this.lang),
            threads: threadCount,
          }, this.lang);
        } else if (p.phase === 'done') {
          pct = 100;
          leftMsg = labT('progDoneLeft', {
            done: p.done,
            total: p.total,
            failed: p.failed > 0 ? labT('progDoneFailed', { n: p.failed }, this.lang) : '',
          }, this.lang);
          rightMsg = p.itemsPerMin > 0 ? labT('progDoneRight', { rate: p.itemsPerMin }, this.lang) : '100%';
        } else if (p.phase === 'cancelled') {
          pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
          leftMsg = labT('progCancelledLeft', { ready: this.readyMap.size }, this.lang);
          rightMsg = `${pct}%`;
        } else if (p.phase === 'error') {
          leftMsg = labT('progErrorLeft', { msg: p.message || labT('progErrorFallback', undefined, this.lang) }, this.lang);
          rightMsg = labT('progErrorRight', undefined, this.lang);
        }

        this.progFillEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        this.progTextLeftEl.textContent = leftMsg;
        this.progTextRightEl.textContent = rightMsg;
      }
    }
  }

  private syncMiniPill(): void {
    if (!this.miniPillEl || !this.miniDotEl || !this.miniTextEl) return;
    const running = this.batchPhase === 'models' || this.batchPhase === 'warmup' || this.batchPhase === 'synthesizing';
    const paused = this.batchPhase === 'paused';
    const active = running || paused;
    const readyCount = this.readyMap.size;

    const shouldShow = !this.panelOpen && active;
    this.miniPillEl.hidden = !shouldShow;
    if (!shouldShow) return;

    this.miniDotEl.classList.toggle('is-pulsing', running);
    this.miniDotEl.classList.toggle('is-done', !active && readyCount > 0);

    const p = this.lastBatchProgress;
    if (active && p) {
      if (p.phase === 'models') {
        const pct = Math.round((p.assetProgress?.overallFraction ?? 0) * 100);
        this.miniTextEl.textContent = labT('miniModels', { pct }, this.lang);
      } else if (p.phase === 'warmup') {
        this.miniTextEl.textContent = labT('miniWarmup', undefined, this.lang);
      } else {
        const eta = formatEta(p.etaSec, this.lang);
        this.miniTextEl.textContent = paused
          ? labT('miniPaused', { done: p.done, total: p.total }, this.lang)
          : labT('miniRunning', { done: p.done, total: p.total, eta }, this.lang);
      }
    } else {
      this.miniTextEl.textContent = labT('miniCustomReady', { n: readyCount }, this.lang);
    }

    if (this.miniPauseBtnEl) {
      this.miniPauseBtnEl.hidden = !active;
      this.miniPauseBtnEl.textContent = labT(paused ? 'btnResume' : 'btnPause', undefined, this.lang);
    }
    if (this.miniWavBtnEl) {
      this.miniWavBtnEl.hidden = readyCount === 0 || this.mode !== 'custom';
    }
    if (this.miniPresetBtnEl) {
      this.miniPresetBtnEl.hidden = this.mode !== 'custom';
    }
  }

  /* ── Batch Synthesis Execution & Stage Streaming ─────────────────────── */

  private buildOrderedPlaylist(): CustomPlaylistItem[] {
    const out: CustomPlaylistItem[] = [];
    for (const id of this.playlistOrder) {
      const item = this.readyMap.get(id);
      if (item) {
        out.push({ ...item, index: out.length + 1 });
      }
    }
    return out;
  }

  private revokeAllReadyAudio(): void {
    for (const item of this.readyMap.values()) {
      this.engine.revokeAudioUrl(item.audioUrl);
    }
    this.readyMap.clear();
    this.playlistOrder = [];
  }

  private enterStageStreaming(activeIdx: number, autoplay: boolean): void {
    const playlist = this.buildOrderedPlaylist();
    if (playlist.length === 0) return;
    const safeIdx = Math.max(0, Math.min(playlist.length - 1, activeIdx));
    this.mode = 'custom';
    this.liveStreamingToStage = true;
    this.closeCustomPanel();
    this.hostApi.setMode?.('custom');
    this.hostApi.onCustomPlaylistUpdated?.(playlist, safeIdx, autoplay);
    this.syncMiniPill();
  }

  private async handleStartBatch(): Promise<void> {
    if (!this.summary) return;
    const allEffective = this.getAllEffectiveItems();
    const chosen = allEffective.filter((it) => this.selectedIds.has(it.id));
    if (chosen.length === 0) return;

    this.closePopover();
    this.revokeAllReadyAudio();
    this.playlistOrder = chosen.map((it) => it.id);
    this.itemStates.clear();
    this.itemErrors.clear();
    for (const it of chosen) {
      this.itemStates.set(it.id, 'running');
    }

    const myRunSeq = ++this.batchRunSeq;
    const sentenceText = this.summary.sentence.cleanText;
    const batchEqualMs = this.equalEnabled ? this.equalMs : 0;
    const batchGapMs = this.interCharGapMs;
    const voiceZh = this.voice === 'male' ? '默认男声' : '默认女声';
    const timingLabel = [
      voiceZh,
      batchEqualMs > 0 ? `${batchEqualMs}ms/字` : '自然语速',
      ...(batchGapMs > 0 ? [`字间 ${batchGapMs}ms`] : []),
    ].join(' · ');
    this.renderVarietyList();

    try {
      await this.engine.startBatch(chosen, this.summary.sentence, {
        appBase: this.appBase,
        voice: this.voice,
        equalMs: batchEqualMs,
        interCharGapMs: batchGapMs,
        minConsonantPct: this.minConsonantEnabled ? 25 : 0,
        cpuPct: this.cpuPct,
        onProgress: (progress) => {
          if (myRunSeq !== this.batchRunSeq) return;
          this.batchPhase = progress.phase;
          this.lastBatchProgress = progress;
          this.syncFooterUI();
          this.syncMiniPill();
        },
        onItemReady: (res) => {
          if (myRunSeq !== this.batchRunSeq) return;
          const playlistItem = toPlaylistItem(res, this.readyMap.size + 1, sentenceText, this.lang, timingLabel);
          this.readyMap.set(res.item.id, playlistItem);
          this.itemStates.set(res.item.id, 'ready');
          this.renderVarietyList();
          this.syncFooterUI();
          this.syncMiniPill();

          if (this.liveStreamingToStage && this.mode === 'custom') {
            const ordered = this.buildOrderedPlaylist();
            const currentIdx = this.hostApi.getActiveCustomIndex?.() ?? 0;
            this.hostApi.onCustomPlaylistUpdated?.(ordered, Math.min(currentIdx, ordered.length - 1), false);
          }
        },
        onItemError: (item, err) => {
          if (myRunSeq !== this.batchRunSeq) return;
          this.itemStates.set(item.id, 'error');
          this.itemErrors.set(item.id, err);
          this.renderVarietyList();
          this.syncFooterUI();
          this.syncMiniPill();
        },
      });
    } catch (error) {
      if (myRunSeq !== this.batchRunSeq) return;
      this.batchPhase = 'error';
      const msg = error instanceof Error ? error.message : String(error);
      this.lastBatchProgress = {
        phase: 'error',
        done: this.readyMap.size,
        total: chosen.length,
        failed: this.itemErrors.size,
        planned: 0,
        queuedForVocoder: 0,
        activeWorkers: 0,
        workerPlan: computeCpuWorkerPlan(this.cpuPct, chosen.length),
        currentTitle: '',
        itemsPerMin: 0,
        etaSec: null,
        message: msg,
      };
      this.syncFooterUI();
      this.syncMiniPill();
    }
  }
}

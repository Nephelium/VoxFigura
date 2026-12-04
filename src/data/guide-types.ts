import type { GuideModuleId, OverlayViewId, SettingsTabId } from '@/stores/workbench';

export type GuideDemoKind =
  | 'main-voqs'
  | 'ipa-rounding'
  | 'm27-roundtrip'
  | 'mixer-phonation'
  | 'continuum-suan-swan'
  | 'dialect-sandhi'
  | 'arranger-prebeat'
  | 'stage-cinema'
  | 'explore-compare';

export type GuideBlueprintKey =
  | 'main'
  | 'ipa'
  | 'm27'
  | 'mixer'
  | 'continuum'
  | 'dialect'
  | 'card'
  | 'arranger'
  | 'stage'
  | 'explore';

export interface GuideUiHotspot {
  id: string;
  label: string;
  area: string;
  what: string;
  example: string;
  shortcut?: string;
}

export interface GuideGoalStep {
  action: string;
  buttons?: string[];
  inputExample?: string;
}

export interface GuideTryAction {
  label: string;
  kind: 'open-module' | 'fill-synthesis' | 'open-card' | 'open-settings' | 'jump-demo' | 'copy-text';
  navId?: string;
  text?: string;
  settingsTab?: SettingsTabId;
}

export interface GuideGoalScenario {
  id: string;
  goal: string;
  badge?: string;
  example?: string;
  steps: GuideGoalStep[];
  tryAction?: GuideTryAction;
}

export interface GuideQuickAudioClip {
  id: string;
  label: string;
  src: string;
  note: string;
  startSec?: number;
  endSec?: number;
  defaultRate?: number;
  tractJson?: string;
  compareTractJson?: string;
  compareLabel?: string;
}

export interface GuideAudioSampleGroup {
  id: string;
  title: string;
  subtitle: string;
  allowSlowRate?: boolean;
  allowAlternate?: boolean;
  clips: GuideQuickAudioClip[];
}

export interface GuideSyntaxTable {
  caption: string;
  tag: string;
  headers: string[];
  rows: string[][];
}

export interface GuideTipItem {
  title: string;
  detail: string;
}

export interface GuideDemoSpec {
  id: string;
  kind: GuideDemoKind;
  title: string;
  subtitle: string;
  requiresEngine: 'none' | 'required' | 'optional-audio' | 'optional-pose';
  tip: string;
  buttonLabel: string;
  autoRun?: boolean;
}

export interface GuideAdvancedSection {
  title: string;
  items: string[];
  chartKey?: 'mainSynthesisPhysics' | 'coarticulation' | 'arrangerOverview' | 'stageCinemaCurves';
}

export interface GuideModuleDoc {
  id: GuideModuleId;
  sectionAnchor: string;
  navTitle: string;
  title: string;
  tagline: string;
  icon: string;
  categoryLabel: string;
  summary: string;
  blueprintKey: GuideBlueprintKey;
  blueprintCaption: string;
  hotspots: GuideUiHotspot[];
  goals: GuideGoalScenario[];
  audioSamples?: GuideAudioSampleGroup[];
  demoSpec?: GuideDemoSpec;
  hasCardSandbox?: boolean;
  hasNotationPlayground?: boolean;
  hasEasingPlayground?: boolean;
  quickTables?: GuideSyntaxTable[];
  tips: GuideTipItem[];
  shortcuts: Array<[string, string]>;
  advanced?: GuideAdvancedSection;
  jumpAction?: {
    label: string;
    overlay?: OverlayViewId;
    settingsTab?: SettingsTabId;
    guideSection?: string;
  };
}

export interface GuideOverviewGoalCard {
  moduleId: GuideModuleId;
  goal: string;
  moduleLabel: string;
  icon: string;
  example: string;
  anchor: string;
  openCardStudio?: boolean;
}

export interface GuideAppendixExample {
  title: string;
  code: string;
  explain: string;
  tryText?: string;
}

export interface GuideAppendixSection {
  id: string;
  icon: string;
  nav: string;
  title: string;
  lead: string;
  cards: Array<{ head: string; body: string; tag?: string }>;
  examples?: GuideAppendixExample[];
  tables?: GuideSyntaxTable[];
  showVoqsCards?: boolean;
  showShortcutFilter?: boolean;
  actionButtons?: Array<{
    label: string;
    icon: string;
    primary?: boolean;
    overlay: OverlayViewId;
    settingsTab?: SettingsTabId;
  }>;
}

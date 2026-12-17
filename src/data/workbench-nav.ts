import { exploreLabel } from '@vocalcut/edition';
import { recordRecentTool } from '@/data/recent-tools';
import { t } from '@/i18n';
import type { ResearchTabId, StudioTabId, WorkbenchStore, WorkspaceId } from '@/stores/workbench';

export interface WorkbenchNavItem {
  id: string;
  workspace: WorkspaceId;
  researchTab?: ResearchTabId;
  studioTab?: StudioTabId;
  readonly label: string;
  readonly shortLabel?: string;
  readonly sidebarLines?: readonly string[];
  artwork: string;
  readonly title: string;
}

const BASE_WORKBENCH_NAV_TAIL: readonly WorkbenchNavItem[] = [
  {
    id: 'main',
    workspace: 'research',
    researchTab: 'main',
    get label() { return t('nav.main.label'); },
    artwork: 'main',
    get title() { return t('nav.main.title'); },
  },
  {
    id: 'ipa',
    workspace: 'research',
    researchTab: 'ipa',
    get label() { return t('nav.ipa.label'); },
    get sidebarLines() { return [t('nav.ipa.line1'), t('nav.ipa.line2')]; },
    artwork: 'ipa',
    get title() { return t('nav.ipa.title'); },
  },
  {
    id: 'm27',
    workspace: 'research',
    researchTab: 'm27',
    get label() { return t('nav.m27.label'); },
    get sidebarLines() { return [t('nav.m27.line1'), t('nav.m27.line2')]; },
    artwork: 'm27',
    get title() { return t('nav.m27.title'); },
  },
  {
    id: 'mixer',
    workspace: 'research',
    researchTab: 'mixer',
    get label() { return t('nav.mixer.label'); },
    get sidebarLines() { return [t('nav.mixer.line1'), t('nav.mixer.line2')]; },
    artwork: 'mixer',
    get title() { return t('nav.mixer.title'); },
  },
  {
    id: 'continuum',
    workspace: 'research',
    researchTab: 'continuum',
    get label() { return t('nav.continuum.label'); },
    artwork: 'continuum',
    get title() { return t('nav.continuum.title'); },
  },
  {
    id: 'dialect',
    workspace: 'research',
    researchTab: 'dialect',
    get label() { return t('nav.dialect.label'); },
    get sidebarLines() { return [t('nav.dialect.line1'), t('nav.dialect.line2')]; },
    artwork: 'dialect',
    get title() { return t('nav.dialect.title'); },
  },
  {
    id: 'arranger',
    workspace: 'studio',
    studioTab: 'arranger',
    get label() { return t('nav.arranger.label'); },
    artwork: 'arranger',
    get title() { return t('nav.arranger.title'); },
  },
  {
    id: 'stage',
    workspace: 'studio',
    studioTab: 'stage',
    get label() { return t('nav.stage.label'); },
    artwork: 'studio',
    get title() { return t('nav.stage.title'); },
  },
];

export function buildWorkbenchNavItems(communityExploreLabel: string): readonly WorkbenchNavItem[] {
  return [
    {
      id: 'home',
      workspace: 'home' as const,
      get label() { return t('nav.home.label'); },
      artwork: 'home',
      get title() { return t('nav.home.title'); },
    },
    ...(communityExploreLabel
      ? [
          {
            id: 'explore',
            workspace: 'explore' as const,
            get label() { return t('nav.explore.label'); },
            artwork: 'assistant',
            get title() { return t('nav.explore.title'); },
          },
        ]
      : []),
    ...BASE_WORKBENCH_NAV_TAIL,
  ];
}

export const WORKBENCH_NAV_ITEMS: readonly WorkbenchNavItem[] = buildWorkbenchNavItems(exploreLabel);

export function isWorkbenchNavActive(store: WorkbenchStore, item: WorkbenchNavItem): boolean {
  if (store.activeOverlay.value !== 'none') return false;
  if (store.activeWorkspace.value !== item.workspace) return false;
  if (item.workspace === 'research') return store.researchTab.value === item.researchTab;
  if (item.workspace === 'studio') return store.studioTab.value === item.studioTab;
  return true;
}

export function selectWorkbenchNav(store: WorkbenchStore, item: WorkbenchNavItem): void {
  if (item.researchTab) store.researchTab.value = item.researchTab;
  if (item.studioTab) store.studioTab.value = item.studioTab;
  recordRecentTool(item.id);
  store.setWorkspace(item.workspace);
}

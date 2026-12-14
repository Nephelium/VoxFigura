import { describe, expect, it } from 'vitest';
import { initialWorkspace } from '@vocalcut/edition';
import {
  WORKBENCH_NAV_ITEMS,
  buildWorkbenchNavItems,
  isWorkbenchNavActive,
  selectWorkbenchNav,
} from '../src/data/workbench-nav';
import { resolveAlternateWebMirror, GITHUB_PAGES_APP_URL, SERVER_WEB_APP_URL } from '../src/data/web-mirrors';
import { resolveStartupWorkspace, useWorkbenchStore } from '../src/stores/workbench';

describe('unified workbench navigation', () => {
  it('places unified explore right below home while keeping initialWorkspace at home', () => {
    const ids = WORKBENCH_NAV_ITEMS.map((item) => item.id);
    const labels = WORKBENCH_NAV_ITEMS.map((item) => item.label);
    const clipItem = WORKBENCH_NAV_ITEMS.find((item) => item.id === 'stage');
    expect(initialWorkspace).toBe('home');
    expect(ids).toEqual(['home', 'explore', 'main', 'ipa', 'm27', 'mixer', 'continuum', 'dialect', 'arranger', 'stage']);
    expect(labels).toEqual([
      '首页',
      '发音探索',
      '语音合成',
      '国际音标表 Plus',
      '声道动态重建',
      '发声调音台',
      '声道连续统',
      '发音词典管理',
      '编曲',
      '剪辑',
    ]);
    expect(clipItem?.artwork).toBe('studio');
  });

  it('keeps home before explore in the Zhihu community edition', () => {
    const communityNav = buildWorkbenchNavItems('知乎探索');
    expect(communityNav.map((item) => item.id)).toEqual([
      'home',
      'explore',
      'main',
      'ipa',
      'm27',
      'mixer',
      'continuum',
      'dialect',
      'arranger',
      'stage',
    ]);
    expect(communityNav[0]?.label).toBe('首页');
    expect(communityNav[1]?.label).toBe('知乎探索');
  });

  it('switches workspace tabs and overlay cleanly while preserving underlying store state', () => {
    const store = useWorkbenchStore();
    const home = WORKBENCH_NAV_ITEMS.find((i) => i.id === 'home')!;
    const arranger = WORKBENCH_NAV_ITEMS.find((i) => i.id === 'arranger')!;
    const stage = WORKBENCH_NAV_ITEMS.find((i) => i.id === 'stage')!;
    const dialect = WORKBENCH_NAV_ITEMS.find((i) => i.id === 'dialect')!;

    expect(isWorkbenchNavActive(store, home)).toBe(true);

    selectWorkbenchNav(store, arranger);
    expect(store.activeWorkspace.value).toBe('studio');
    expect(store.studioTab.value).toBe('arranger');
    expect(isWorkbenchNavActive(store, arranger)).toBe(true);
    expect(isWorkbenchNavActive(store, stage)).toBe(false);

    selectWorkbenchNav(store, dialect);
    expect(store.activeWorkspace.value).toBe('research');
    expect(store.researchTab.value).toBe('dialect');
    expect(isWorkbenchNavActive(store, dialect)).toBe(true);
    expect(isWorkbenchNavActive(store, arranger)).toBe(false);

    store.openOverlay('settings');
    expect(isWorkbenchNavActive(store, dialect)).toBe(false);

    selectWorkbenchNav(store, stage);
    expect(store.activeOverlay.value).toBe('none');
    expect(store.activeWorkspace.value).toBe('studio');
    expect(store.studioTab.value).toBe('stage');
    expect(isWorkbenchNavActive(store, stage)).toBe(true);
    selectWorkbenchNav(store, home);
    expect(isWorkbenchNavActive(store, home)).toBe(true);
  });

  it('defaults navPlacement to left and toggles cleanly to top and back', () => {
    const store = useWorkbenchStore();
    expect(store.navPlacement.value).toBe('left');
    store.setLayoutPrefs({ navPlacement: 'top' });
    expect(store.navPlacement.value).toBe('top');
    store.setLayoutPrefs({ navPlacement: 'left' });
    expect(store.navPlacement.value).toBe('left');
  });

  it('defaults static web builds to home unless returning from Zhihu OAuth callback', () => {
    expect(resolveStartupWorkspace({ staticWeb: true, hasExplore: true, search: '', fallback: 'explore' })).toBe('home');
    expect(
      resolveStartupWorkspace({ staticWeb: true, hasExplore: true, search: '?zhihu_oauth=ok', fallback: 'explore' }),
    ).toBe('explore');
    expect(
      resolveStartupWorkspace({
        staticWeb: true,
        hasExplore: true,
        search: '?zhihu_oauth=error&reason=CODE_MISSING',
        fallback: 'explore',
      }),
    ).toBe('explore');
    expect(resolveStartupWorkspace({ staticWeb: false, hasExplore: true, search: '', fallback: 'explore' })).toBe(
      'explore',
    );
  });

  it('resolves bidirectional mirror switch links between GitHub Pages and the domestic server', () => {
    const onGithub = resolveAlternateWebMirror('nephelium.github.io');
    expect(onGithub.currentKind).toBe('github');
    expect(onGithub.targetUrl).toBe(SERVER_WEB_APP_URL);

    const onServer = resolveAlternateWebMirror('www.phonetictoolbox.com');
    expect(onServer.currentKind).toBe('server');
    expect(onServer.targetUrl).toBe(GITHUB_PAGES_APP_URL);
  });
});

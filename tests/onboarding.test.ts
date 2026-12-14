import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_TOUR_DEFINITIONS,
  getAvailableTourList,
  TOUR_DEFINITIONS,
  type TourPageId,
} from '../src/data/onboarding-tours';
import { EXPLORE_TOUR_DEFINITION as HACKATHON_EXPLORE_TOUR } from '../src/editions/hackathon/tour-explore';
import { EXPLORE_TOUR_DEFINITION as PUBLIC_EXPLORE_TOUR } from '../src/data/tour-explore';
import { isLikelyAudioBuffer } from '../src/data/onboarding-samples';
import { resetOnboardingStoreForTests, useOnboardingStore } from '../src/stores/onboarding';
import { cardDemoNoticeOpen, cardStudioOpen } from '../src/components/phonetic-card/session';
import { colorModeByLocalTime } from '../src/styles/themes';

function makeLocalStorageMock() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe('onboarding spotlight tour definitions', () => {
  it('covers all 11 workspaces & card studio with valid steps and clean naming', () => {
    const allDefs = {
      ...BASE_TOUR_DEFINITIONS,
      explore: PUBLIC_EXPLORE_TOUR,
    };
    const allIds = Object.keys(allDefs) as TourPageId[];
    expect(allIds).toHaveLength(11);

    const forbiddenLegacyNames = /\b(Stage\s*4|Stage\s*5|KF2Tract)\b/i;
    const uiEmojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

    for (const id of allIds) {
      const def = allDefs[id];
      expect(def.steps.length).toBeGreaterThanOrEqual(3);
      for (const step of def.steps) {
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(step.body.trim().length).toBeGreaterThan(0);
        expect(step.title).not.toMatch(forbiddenLegacyNames);
        expect(step.body).not.toMatch(forbiddenLegacyNames);
        expect(step.title).not.toMatch(uiEmojiPattern);
        expect(step.body).not.toMatch(uiEmojiPattern);
      }
    }
    expect(JSON.stringify(PUBLIC_EXPLORE_TOUR)).not.toMatch(/知乎|刘看山|kanshan|zhida|\bzhihu\b/i);
  });

  it('supports unified explore in TOUR_DEFINITIONS while filtering properly by hasExplore flag', () => {
    const withoutExplore = getAvailableTourList(false).map((t) => t.pageId);
    expect(withoutExplore).toContain('home');
    expect(withoutExplore).toContain('card');
    expect(withoutExplore).not.toContain('explore');
    expect(withoutExplore).toHaveLength(10);

    const withExplore = getAvailableTourList(true).map((t) => t.pageId);
    expect(withExplore).toContain('explore');
    expect(withExplore).toHaveLength(11);
    expect(TOUR_DEFINITIONS.explore?.pageId).toBe('explore');
  });

  it('starts home with style picker, omits it from explore, and keeps concise, valid tour steps', () => {
    expect(BASE_TOUR_DEFINITIONS.home.steps[0]?.widget).toBe('appearance-picker');
    expect(PUBLIC_EXPLORE_TOUR.steps.some((s) => s.widget === 'appearance-picker')).toBe(false);
    expect(HACKATHON_EXPLORE_TOUR.steps.some((s) => s.widget === 'appearance-picker')).toBe(false);
    expect(HACKATHON_EXPLORE_TOUR.steps[0]?.id).toBe('explore-cases');
    const exploreIds = HACKATHON_EXPLORE_TOUR.steps.map((s) => s.id);
    expect(exploreIds).toContain('explore-article-pager');
    expect(exploreIds.indexOf('explore-cases')).toBeLessThan(exploreIds.indexOf('explore-article-pager'));
    const explorePagerStep = HACKATHON_EXPLORE_TOUR.steps.find((s) => s.id === 'explore-article-pager');
    expect(explorePagerStep?.allowPageInteraction).toBe(true);
    expect(explorePagerStep?.action?.id).toBe('explore-next-article');
    const publicExploreSteps = PUBLIC_EXPLORE_TOUR.steps;
    expect(publicExploreSteps.find((s) => s.id === 'explore-search')?.action?.id).toBe('explore-demo-search-help');
    const publicReaderStep = publicExploreSteps.find((s) => s.id === 'explore-reader');
    expect(publicReaderStep?.action?.id).toBe('explore-demo-local-voqs');
    expect(publicReaderStep?.action?.label).toContain('ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}');
    const publicAuditionStep = publicExploreSteps.find((s) => s.id === 'explore-audition');
    expect(publicAuditionStep?.action?.id).toBe('explore-demo-local-french');
    expect(publicAuditionStep?.action?.label).toContain('ʒə vudʁɛ yn baɡɛt');

    const exploreReaderSrc = readFileSync(
      resolve(__dirname, '../src/components/explore/ExploreReaderPanel.vue'),
      'utf8',
    );
    expect(exploreReaderSrc).toContain("actionId === 'explore-demo-search-help'");
    expect(exploreReaderSrc).toContain('await openSearchHit(targetHit)');
    expect(exploreReaderSrc).toContain("actionId === 'explore-demo-local-voqs'");
    expect(exploreReaderSrc).toContain("actionId === 'explore-demo-local-french'");

    const explorePanelSrc = readFileSync(
      resolve(__dirname, '../src/editions/hackathon/ExploreZhihuPanel.vue'),
      'utf8',
    );
    expect(explorePanelSrc).toContain('data-tour="explore-article-pager"');
    expect(explorePanelSrc).toContain("detail.actionId === 'explore-next-article'");
    const homeIds = BASE_TOUR_DEFINITIONS.home.steps.map((s) => s.id);
    expect(homeIds).toContain('home-synth-speaker');
    expect(homeIds).not.toContain('home-synth-pose');
    expect(homeIds).toContain('home-synth-render');

    const m27Ids = BASE_TOUR_DEFINITIONS.m27.steps.map((s) => s.id);
    expect(m27Ids).toContain('m27-align');
    expect(m27Ids).toContain('m27-run');
    expect(m27Ids).toContain('m27-transport');
    expect(m27Ids).toContain('m27-realtime');
    expect(m27Ids).toContain('m27-handoff');
    expect(BASE_TOUR_DEFINITIONS.m27.steps.find((s) => s.id === 'm27-align')?.action?.id).toBe('m27-align-demo');
    expect(BASE_TOUR_DEFINITIONS.m27.steps.find((s) => s.id === 'm27-run')?.action?.id).toBe('m27-run-demo');
    expect(BASE_TOUR_DEFINITIONS.m27.steps.find((s) => s.id === 'm27-transport')?.action?.id).toBe('m27-play-neural');
    expect(BASE_TOUR_DEFINITIONS.m27.steps.find((s) => s.id === 'm27-right')?.action?.id).toBe('m27-toggle-labels');
    expect(BASE_TOUR_DEFINITIONS.m27.steps.length).toBeGreaterThanOrEqual(7);

    const mainIds = BASE_TOUR_DEFINITIONS.main.steps.map((s) => s.id);
    expect(mainIds).toContain('main-files');
    expect(mainIds).toContain('main-corpus-play');
    expect(mainIds).toContain('main-g2p-demo');
    expect(mainIds.indexOf('main-files')).toBeLessThan(mainIds.indexOf('main-corpus-play'));
    expect(mainIds.indexOf('main-corpus-play')).toBeLessThan(mainIds.indexOf('main-g2p-demo'));
    expect(mainIds).toContain('main-tract');
    expect(mainIds).toContain('main-trio');
    expect(mainIds).toContain('main-inspector');
    expect(mainIds).toContain('main-timeline');
    const mainDemoStep = BASE_TOUR_DEFINITIONS.main.steps.find((s) => s.id === 'main-g2p-demo');
    expect(mainDemoStep?.action?.id).toBe('main-compile-voqs-demo');
    expect(BASE_TOUR_DEFINITIONS.main.steps.find((s) => s.id === 'main-files')?.action?.id).toBe('main-load-builtin-corpus');
    expect(BASE_TOUR_DEFINITIONS.main.steps.find((s) => s.id === 'main-corpus-play')?.action?.id).toBe('main-play-corpus-demo');
    expect(BASE_TOUR_DEFINITIONS.main.steps.find((s) => s.id === 'main-inspector')?.action?.id).toBe('main-toggle-tract-params');
    expect(BASE_TOUR_DEFINITIONS.main.steps.length).toBeGreaterThanOrEqual(7);

    const ipaSteps = BASE_TOUR_DEFINITIONS.ipa.steps;
    const ipaIds = ipaSteps.map((s) => s.id);
    expect(ipaSteps.length).toBeGreaterThanOrEqual(6);
    expect(ipaIds).toContain('ipa-system-tabs');
    expect(ipaIds).toContain('ipa-pose-set');
    expect(ipaIds).toContain('ipa-vowels');
    expect(ipaIds).toContain('ipa-timeline');
    expect(ipaIds).toContain('ipa-tract-viewport');
    expect(ipaIds).toContain('ipa-downloads');
    expect(ipaSteps.find((s) => s.id === 'ipa-vowels')?.action?.id).toBe('ipa-tour-select-y');
    expect(ipaSteps.find((s) => s.id === 'ipa-timeline')?.action?.id).toBe('ipa-tour-play-current');
    expect(ipaSteps.find((s) => s.id === 'ipa-downloads')?.action?.id).toBe('ipa-tour-preview-voqs');
    for (const step of ipaSteps) {
      expect(step.body).not.toContain('655 入口');
      expect(step.body).not.toContain('JD2 / W02');
    }

    const mixerIds = BASE_TOUR_DEFINITIONS.mixer.steps.map((s) => s.id);
    expect(BASE_TOUR_DEFINITIONS.mixer.steps.length).toBeGreaterThanOrEqual(6);
    expect(mixerIds).toContain('mixer-compare');
    expect(BASE_TOUR_DEFINITIONS.mixer.steps.find((s) => s.id === 'mixer-input')?.action?.id).toBe('mixer-load-demo');
    expect(BASE_TOUR_DEFINITIONS.continuum.steps.map((s) => s.id)).toContain('continuum-locks');

    const dialectIds = BASE_TOUR_DEFINITIONS.dialect.steps.map((s) => s.id);
    expect(BASE_TOUR_DEFINITIONS.dialect.steps.length).toBeGreaterThanOrEqual(5);
    expect(dialectIds).toContain('dialect-library');
    expect(dialectIds).toContain('dialect-editor');
    expect(dialectIds).toContain('dialect-sandhi-tab');
    expect(dialectIds).toContain('dialect-tone-board');

    expect(BASE_TOUR_DEFINITIONS.arranger.steps.length).toBeGreaterThanOrEqual(7);
    const arrangerIds = BASE_TOUR_DEFINITIONS.arranger.steps.map((s) => s.id);
    expect(arrangerIds).toContain('arranger-lyrics');
    expect(arrangerIds).toContain('arranger-lyric-draw');
    expect(arrangerIds.indexOf('arranger-lyrics')).toBeLessThan(arrangerIds.indexOf('arranger-lyric-draw'));
    expect(arrangerIds).toContain('arranger-roll-tools');
    expect(arrangerIds).toContain('arranger-tracks');
    expect(arrangerIds).toContain('arranger-footer');
    expect(BASE_TOUR_DEFINITIONS.arranger.steps.find((s) => s.id === 'arranger-tracks')?.action?.id).toBe('arranger-load-demo');
    const arrangerLyricsStep = BASE_TOUR_DEFINITIONS.arranger.steps.find((s) => s.id === 'arranger-lyrics');
    const arrangerDrawStep = BASE_TOUR_DEFINITIONS.arranger.steps.find((s) => s.id === 'arranger-lyric-draw');
    expect(arrangerLyricsStep?.body).toContain('解析歌词');
    expect(arrangerDrawStep?.body).toContain('逐字画旋律');
    expect(arrangerDrawStep?.action?.id).toBe('arranger-try-lyric-draw');

    const arrangerViewSrc = readFileSync(
      resolve(__dirname, '../src/components/studio/StudioArrangerView.vue'),
      'utf8',
    );
    const pianoRollSrc = readFileSync(
      resolve(__dirname, '../src/components/studio/AlignedPianoRoll.vue'),
      'utf8',
    );
    expect(arrangerViewSrc).toContain('data-tour="arranger-lyric-assist"');
    expect(arrangerViewSrc).toContain("actionId === 'arranger-try-lyric-draw'");
    const createNotesMatch = arrangerViewSrc.match(/function createNotes\([\s\S]*?\n\}/);
    expect(createNotesMatch?.[0]).toBeTruthy();
    expect(createNotesMatch?.[0]).not.toContain('ringKey(');
    expect(pianoRollSrc).toContain('movePitchGesture(event, false)');

    expect(BASE_TOUR_DEFINITIONS.stage.steps.length).toBeGreaterThanOrEqual(7);
    const stageIds = BASE_TOUR_DEFINITIONS.stage.steps.map((s) => s.id);
    expect(stageIds).toContain('stage-cinema');
    expect(stageIds).toContain('stage-keyframes');
    expect(stageIds).toContain('stage-subtitles');
    expect(stageIds).toContain('stage-beat-sync');
    expect(BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-media')?.action?.id).toBe('stage-load-demo');
    expect(BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-cinema')?.action?.id).toBe('stage-preview-cinema');
    expect(BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-keyframes')?.action?.id).toBe('stage-focus-v1');
    expect(BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-subtitles')?.action?.id).toBe('stage-focus-v3');
    // Verify corrected magnet shortcut in stage tour
    expect(BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-beat-sync')?.tip ?? BASE_TOUR_DEFINITIONS.stage.steps.find((s) => s.id === 'stage-beat-sync')?.body).toContain('N');

    const cardSteps = BASE_TOUR_DEFINITIONS.card.steps;
    const cardIds = cardSteps.map((s) => s.id);
    expect(cardSteps.length).toBeGreaterThanOrEqual(6);
    expect(cardIds).toContain('card-gallery');
    expect(cardIds).toContain('card-canvas-drag');
    expect(cardIds).toContain('card-layout-section');
    expect(cardIds).toContain('card-inspector-style');
    expect(cardIds).toContain('card-inspector-module');
    expect(cardIds).toContain('card-export-footer');
    expect(cardSteps.find((s) => s.id === 'card-inspector-style')?.action?.id).toBe('card-demo-toggle-header');
    const cardTourText = JSON.stringify(BASE_TOUR_DEFINITIONS.card);
    expect(cardTourText).not.toMatch(/知乎|刘看山|kanshan|zhida[-_]|\bzhihu\b/i);

    // Every spotlight bubble stays concise and jargon-free
    const allDefs = { ...BASE_TOUR_DEFINITIONS, explore: PUBLIC_EXPLORE_TOUR };
    for (const def of Object.values(allDefs)) {
      for (const step of def.steps) {
        expect(step.body.length).toBeLessThanOrEqual(95);
      }
    }
    const allToursText = JSON.stringify(allDefs);
    expect(allToursText).not.toMatch(/端侧\s*8\s*模|37\.44\s*M|77\.61\s*MiB|内置中英联合对齐|V5-Hybrid-TD-FIR|252\s*词表/);
  });
});

describe('local-time adaptive color mode', () => {
  it('picks light during daytime (06:00-18:59) and dark at night', () => {
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 6, 0, 0))).toBe('light');
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 13, 30, 0))).toBe('light');
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 18, 59, 59))).toBe('light');
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 19, 0, 0))).toBe('dark');
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 23, 30, 0))).toBe('dark');
    expect(colorModeByLocalTime(new Date(2026, 10, 25, 5, 59, 59))).toBe('dark');
  });
});

describe('onboarding audio binary guard', () => {
  it('accepts RIFF/WAVE headers and rejects HTML fallback bytes', () => {
    const wav = new Uint8Array(64);
    wav.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    wav.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
    expect(isLikelyAudioBuffer(wav.buffer)).toBe(true);

    const htmlText = '<!doctype html><html><body>SPA</body></html>';
    const htmlBytes = new TextEncoder().encode(htmlText);
    expect(isLikelyAudioBuffer(htmlBytes.buffer)).toBe(false);

    const tiny = new Uint8Array(12);
    expect(isLikelyAudioBuffer(tiny.buffer)).toBe(false);
  });
});

describe('onboarding store lifecycle & persistence', () => {
  beforeEach(() => {
    resetOnboardingStoreForTests();
    vi.stubGlobal('window', {
      localStorage: makeLocalStorageMock(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      },
    });
  });

  afterEach(() => {
    resetOnboardingStoreForTests();
    vi.unstubAllGlobals();
  });

  it('triggers only once on first visit and remembers completion', () => {
    const store = useOnboardingStore();
    expect(store.maybeAutoStart('main')).toBe(true);
    expect(store.isActive.value).toBe(true);
    expect(store.activePageId.value).toBe('main');
    expect(store.activeStepIndex.value).toBe(0);

    // Next visit blocked while completed
    const stepCount = store.currentTour.value?.steps.length ?? 0;
    for (let i = 0; i < stepCount; i++) {
      store.nextStep();
    }
    expect(store.isActive.value).toBe(false);
    expect(store.completedPages.value.main).toBe(true);
    expect(store.maybeAutoStart('main')).toBe(false);

    // Reloading store from localStorage still remembers completion
    resetOnboardingStoreForTests();
    const reloaded = useOnboardingStore();
    expect(reloaded.completedPages.value.main).toBe(true);
    expect(reloaded.maybeAutoStart('main')).toBe(false);
  });

  it('supports skip, per-module mute, global auto toggle, single-page reset, and full reset', () => {
    const store = useOnboardingStore();
    expect(store.maybeAutoStart('continuum')).toBe(true);
    store.goToStep(99);
    expect(store.activeStepIndex.value).toBe((store.currentTour.value?.steps.length ?? 1) - 1);
    store.prevStep();
    expect(store.activeStepIndex.value).toBe((store.currentTour.value?.steps.length ?? 2) - 2);

    store.skipTour();
    expect(store.isActive.value).toBe(false);
    expect(store.completedPages.value.continuum).toBe(true);

    store.resetPage('continuum');
    expect(store.completedPages.value.continuum).toBeUndefined();
    expect(store.maybeAutoStart('continuum')).toBe(true);

    // Muting from the tour overlay only disables auto-prompt for the current module
    store.disableCurrentPageAutoAndClose();
    expect(store.autoEnabled.value).toBe(true);
    expect(store.isActive.value).toBe(false);
    expect(store.completedPages.value.continuum).toBe(true);
    expect(store.maybeAutoStart('continuum')).toBe(false);

    // Other unvisited modules still auto-prompt on first visit, even after reload
    resetOnboardingStoreForTests();
    const reloaded = useOnboardingStore();
    expect(reloaded.autoEnabled.value).toBe(true);
    expect(reloaded.maybeAutoStart('continuum')).toBe(false);
    expect(reloaded.maybeAutoStart('ipa')).toBe(true);
    expect(reloaded.activePageId.value).toBe('ipa');
    reloaded.pauseWithoutCompleting();

    // Confirmed global disable turns off auto-prompts across all unvisited modules and persists
    expect(reloaded.maybeAutoStart('ipa')).toBe(true);
    reloaded.disableAllAutoAndClose();
    expect(reloaded.autoEnabled.value).toBe(false);
    expect(reloaded.isActive.value).toBe(false);
    expect(reloaded.completedPages.value.ipa).toBe(true);
    expect(reloaded.maybeAutoStart('main')).toBe(false);

    resetOnboardingStoreForTests();
    const afterGlobalDisable = useOnboardingStore();
    expect(afterGlobalDisable.autoEnabled.value).toBe(false);
    expect(afterGlobalDisable.maybeAutoStart('main')).toBe(false);
    expect(afterGlobalDisable.maybeAutoStart('card')).toBe(false);

    // Global auto toggle in Settings & full reset restore auto-prompts
    afterGlobalDisable.setAutoEnabled(true);
    expect(afterGlobalDisable.autoEnabled.value).toBe(true);
    expect(afterGlobalDisable.maybeAutoStart('main')).toBe(true);
    afterGlobalDisable.pauseWithoutCompleting();

    afterGlobalDisable.setAutoEnabled(false);
    expect(afterGlobalDisable.autoEnabled.value).toBe(false);
    expect(afterGlobalDisable.maybeAutoStart('main')).toBe(false);

    afterGlobalDisable.resetAllTours();
    expect(afterGlobalDisable.autoEnabled.value).toBe(true);
    expect(afterGlobalDisable.completedPages.value).toEqual({});
    expect(afterGlobalDisable.maybeAutoStart('ipa')).toBe(true);
  });

  it('wires per-module mute and confirmed global disable modal with replay instructions', () => {
    const overlaySrc = readFileSync(
      resolve(__dirname, '../src/components/onboarding/SpotlightTourOverlay.vue'),
      'utf8',
    );
    const modalSrc = readFileSync(
      resolve(__dirname, '../src/components/onboarding/TourDisableAllModal.vue'),
      'utf8',
    );

    expect(overlaySrc).toContain('onboarding.disableCurrentPageAutoAndClose()');
    expect(overlaySrc).toContain('openDisableAllConfirm');
    expect(overlaySrc).toContain('onboarding.disableAllAutoAndClose()');
    expect(overlaySrc).toContain('TourDisableAllModal');

    expect(modalSrc).toContain('全站所有模块');
    expect(modalSrc).toContain('帮助与关于');
    expect(modalSrc).toContain('重播本页操作指引');
    expect(modalSrc).toContain('确认关闭全站指引');
  });

  it('auto-triggers phonetic card tour once on first open and tracks completion', () => {
    const store = useOnboardingStore();
    expect(store.maybeAutoStart('card')).toBe(true);
    expect(store.activePageId.value).toBe('card');
    expect(store.currentTour.value?.steps.length).toBeGreaterThanOrEqual(6);

    // Pausing without completing does not mark card tour completed
    store.pauseWithoutCompleting();
    expect(store.isActive.value).toBe(false);
    expect(store.completedPages.value.card).toBeUndefined();
    expect(store.maybeAutoStart('card')).toBe(true);

    // Finishing marks card tour completed and persists
    store.finishTour();
    expect(store.completedPages.value.card).toBe(true);
    expect(store.maybeAutoStart('card')).toBe(false);
  });

  it('defers card spotlight tour while demo preview notice dialog is open and resumes once dismissed', () => {
    const store = useOnboardingStore();
    const fakeWb = {
      activeWorkspace: { value: 'home' },
      researchTab: { value: 'main' },
      studioTab: { value: 'arranger' },
      activeOverlay: { value: 'none' },
      activeModuleGuide: { value: null },
      exportModalWorkspace: { value: null },
      referencesModalOpen: { value: false },
      styleLabOpen: { value: false },
    };
    try {
      cardStudioOpen.value = true;
      cardDemoNoticeOpen.value = true;
      expect(store.resolvePageIdFromWorkbench(fakeWb as never)).toBeNull();

      cardDemoNoticeOpen.value = false;
      expect(store.resolvePageIdFromWorkbench(fakeWb as never)).toBe('card');
    } finally {
      cardDemoNoticeOpen.value = false;
      cardStudioOpen.value = false;
    }
  });
});

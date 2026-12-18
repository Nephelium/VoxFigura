import { createApp } from 'vue';
import '@/styles/fonts.css';
import '@/styles/tokens.css';
import '@/styles/skins.css';
import '@/styles/backdrops.css';
import '@/styles/base.css';
import '@/styles/workstation.css';
import '@/styles/surface-art.css';
import App from './App.vue';
import { initI18n } from '@/i18n';
import { installVitePreloadErrorGuard } from '@/utils/chunk-recovery';

installVitePreloadErrorGuard({
  onStaleChunk: () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vocalcut:stale-chunk'));
    }
  },
});

async function startWorkbench() {
  if (import.meta.env.MODE === 'web') {
    const { reloadForBrowserSynthesis } = await import('./data/browser-page-isolation');
    if (await reloadForBrowserSynthesis()) return;
  }
  await initI18n();
  if (!__APP_STATIC_WEB__) {
    // Mirror user-built lexicons to the local proxy so they survive port / origin changes.
    void import('./data/user-lexicon-backup').then(module => module.startUserLexiconBackup()).catch(() => {});
  }
  createApp(App).mount('#app');
  if (typeof window !== 'undefined' && window.location?.hostname === 'nephelium.github.io') {
    void fetch('https://www.phonetictoolbox.com/voxfigura/stats/gh-view', {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {});
  }
  if (__APP_STATIC_WEB__) {
    window.setTimeout(() => {
      void import('./data/browser-synthesis-warmup').then(module => module.warmBrowserSynthesisOnEntry()).catch(() => {});
    }, 0);
  }
}

void startWorkbench();

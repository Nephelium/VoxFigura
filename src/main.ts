import { createApp } from 'vue';
import '@/styles/fonts.css';
import '@/styles/tokens.css';
import '@/styles/skins.css';
import '@/styles/backdrops.css';
import '@/styles/base.css';
import '@/styles/workstation.css';
import '@/styles/surface-art.css';
import App from './App.vue';

async function startWorkbench() {
  if (import.meta.env.MODE === 'web' || import.meta.env.MODE === 'hackathon-web') {
    const { reloadForBrowserSynthesis } = await import('./data/browser-page-isolation');
    if (await reloadForBrowserSynthesis()) return;
  }
  createApp(App).mount('#app');
  if (__APP_STATIC_WEB__) {
    window.setTimeout(() => {
      void import('./data/browser-synthesis-warmup').then(module => module.warmBrowserSynthesisOnEntry()).catch(() => {});
    }, 0);
  }
}

void startWorkbench();

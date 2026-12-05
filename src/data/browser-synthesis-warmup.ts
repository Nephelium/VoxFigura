import { browserModelCacheEntry, browserModelCatalog } from './browser-models';
import {
  reportBrowserModelActivity,
  setBrowserWarmupActive,
  type BrowserPreloadItemState,
} from './browser-model-activity';

const CORE_STARTUP_ASSET_IDS = [
  'Text2Prosody-Lite',
  'IPA2Tract-Lite',
  'Tract2Area-Proxy',
  'Tract2Vox-Lite',
  'canonical-m33-poses-narrow',
  'ref-dynamic-m33-bank',
  'tract2vox-m33-nsf-params',
  'default-ipa-poses',
  'phonetic-lexicon-mandarin',
  'phonetic-lexicon-english',
  'synthesis-preview-embedding',
  'synthesis-female-embedding',
  'ipa-recorded-poses',
  'ipa-reference-evidence',
  'formants-recorded',
  'formants-transfer-JD2',
] as const;

export async function warmBrowserSynthesisOnEntry(): Promise<void> {
  setBrowserWarmupActive(true);
  const planItems: Record<string, BrowserPreloadItemState> = {};
  try {
    const models = await browserModelCatalog();
    await Promise.all(
      CORE_STARTUP_ASSET_IDS.map(async (id) => {
        const asset = models[id];
        if (!asset) return;
        const entry = await browserModelCacheEntry(id).catch(() => undefined);
        planItems[id] = { bytes: asset.bytes, cached: Boolean(entry?.present) };
      }),
    );
    const initiallyReady = Object.values(planItems).every((item) => item.cached);
    reportBrowserModelActivity({
      type: 'preload-plan',
      items: { ...planItems },
      ready: initiallyReady,
    });

    const tasks: Promise<unknown>[] = [];
    if (models['Text2Prosody-Lite']) {
      tasks.push(
        import('./browser-prosody').then(({ browserProsody }) =>
          browserProsody('好 hello', 'auto', 165, { background: true }),
        ),
      );
    }
    if (models['IPA2Tract-Lite'] && models['Tract2Area-Proxy'] && models['canonical-m33-poses-narrow']) {
      tasks.push(import('./browser-ipa2tract').then(({ prepareBrowserIpaArticulation }) => prepareBrowserIpaArticulation()));
    }
    if (models['Tract2Vox-Lite'] && models['synthesis-preview-embedding']) {
      tasks.push(warmVocoder());
    }
    for (const id of ['synthesis-female-embedding', 'ipa-recorded-poses', 'formants-recorded', 'formants-transfer-JD2'] as const) {
      if (models[id]) tasks.push(import('./browser-models').then(({ browserModelBytes }) => browserModelBytes(id)));
    }
    // Each foreground operation can retry its own model if a background download failed.
    const results = await Promise.allSettled(tasks);
    const anyFailed = results.some((r) => r.status === 'rejected');
    const updatedItems: Record<string, BrowserPreloadItemState> = {};
    await Promise.all(
      Object.entries(planItems).map(async ([id, item]) => {
        const entry = await browserModelCacheEntry(id).catch(() => undefined);
        updatedItems[id] = { bytes: item.bytes, cached: Boolean(entry?.present) };
      }),
    );
    reportBrowserModelActivity({
      type: 'preload-plan',
      items: updatedItems,
      ready: !anyFailed || Object.values(updatedItems).every((i) => i.cached),
      error: anyFailed && !Object.values(updatedItems).every((i) => i.cached)
        ? '部分模型预加载未完成，使用时仍会自动按需补全。'
        : undefined,
    });
  } catch {
    reportBrowserModelActivity({
      type: 'preload-plan',
      items: planItems,
      ready: true,
      error: '模型预加载检查暂未完成，可进入工作台后按需加载。',
    });
  } finally {
    setBrowserWarmupActive(false);
  }
}

async function warmVocoder(): Promise<void> {
  const [{ defaultBrowserSpeakerEmbedding }, { prepareBrowserVocoder, renderBrowserVocoder }, { M27_REST_PA }, { REST_M33_PHYS }] =
    await Promise.all([import('./browser-synthesis'), import('./browser-vocoder'), import('./browser-m27'), import('./browser-m33')]);
  const [embedding] = await Promise.all([defaultBrowserSpeakerEmbedding(), prepareBrowserVocoder()]);
  const rest27 = Array.from(M27_REST_PA);
  const rest33 = Array.from(REST_M33_PHYS);
  await renderBrowserVocoder(
    [rest27, rest27, rest27, rest27],
    embedding,
    [],
    50,
    undefined,
    {
      m33Rows: [rest33, rest33, rest33, rest33],
      f0Hz: Float32Array.of(130, 130, 130, 130),
      voiced: Float32Array.of(0, 0, 0, 0),
    },
  );
}

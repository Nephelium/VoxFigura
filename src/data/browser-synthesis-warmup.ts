import { browserModelCatalog } from './browser-models';
import { setBrowserWarmupActive } from './browser-model-activity';

export async function warmBrowserSynthesisOnEntry(): Promise<void> {
  setBrowserWarmupActive(true);
  try {
    const models = await browserModelCatalog();
    const tasks: Promise<unknown>[] = [];
    if (models['Text2Prosody-Lite']) {
      tasks.push(
        import('./browser-prosody').then(({ browserProsody }) =>
          browserProsody('好 hello', 'auto', 165, { background: true }),
        ),
      );
    }
    if (models['IPA2Tract-Lite'] && models['Tract2Area-Proxy'] && models['canonical-ipa-poses-narrow']) {
      tasks.push(import('./browser-ipa2tract').then(({ prepareBrowserIpaArticulation }) => prepareBrowserIpaArticulation()));
    }
    if (models['Tract2Vox-Lite'] && models['synthesis-preview-embedding'] && models['tract2vox-noise']) {
      tasks.push(warmVocoder());
    }
    // Each foreground operation can retry its own model if a background download failed.
    await Promise.allSettled(tasks);
  } finally {
    setBrowserWarmupActive(false);
  }
}

async function warmVocoder(): Promise<void> {
  const [{ defaultBrowserSpeakerEmbedding }, { prepareBrowserVocoder, renderBrowserVocoder }, { M27_REST_PA }] =
    await Promise.all([import('./browser-synthesis'), import('./browser-vocoder'), import('./browser-m27')]);
  const [embedding] = await Promise.all([defaultBrowserSpeakerEmbedding(), prepareBrowserVocoder()]);
  const rest = Array.from(M27_REST_PA);
  await renderBrowserVocoder([rest, rest, rest, rest], embedding, [], 50);
}

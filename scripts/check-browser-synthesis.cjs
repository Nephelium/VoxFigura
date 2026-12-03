/**
 * Exercise actual text and VoQS compile/play controls in the local web build.
 *
 * node scripts/check-browser-synthesis.cjs --base-url http://127.0.0.1:4327/VoxFigura/ \
 *   --chromium <chrome-or-edge> [--playwright-module <playwright/index.mjs>] [--artifact-dir <directory>]
 */
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');

const { values: options } = parseArgs({ options: {
  'base-url': { type: 'string' },
  chromium: { type: 'string' },
  'playwright-module': { type: 'string' },
  'artifact-dir': { type: 'string' },
  help: { type: 'boolean' },
} });
const cases = [
  { id: 'nihao', text: '你好' },
  { id: 'voqs', text: "['nɔməl 'vɔɪs. {F fɔl'sɛtoʊ F}. {W 'wɪspəɹi W}]" },
];

function saveAudio(id, wave) {
  if (!options['artifact-dir']) return;
  mkdirSync(options['artifact-dir'], { recursive: true });
  const wav = Buffer.alloc(44 + wave.samples.length * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(wave.rate, 24);
  wav.writeUInt32LE(wave.rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wave.samples.length * 2, 40);
  wave.samples.forEach((sample, i) => {
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + i * 2);
  });
  writeFileSync(join(options['artifact-dir'], 'browser-ui-' + id + '.wav'), wav);
}

async function main() {
  if (options.help || !options['base-url'] || !options.chromium) {
    console.log('Usage: node scripts/check-browser-synthesis.cjs --base-url <web-local URL> --chromium <chrome-or-edge> [--playwright-module <module>] [--artifact-dir <directory>]');
    process.exitCode = options.help ? 0 : 2;
    return;
  }
  const { chromium } = options['playwright-module']
    ? await import(pathToFileURL(resolve(options['playwright-module'])).href)
    : await import('playwright');
  const browser = await chromium.launch({ executablePath: options.chromium });
  const engineRequests = [];
  const modelResponses = new Map();
  try {
    const page = await browser.newPage({ viewport: { width: 1660, height: 1040 } });
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (/\/api\/(?:vtl\/synth|models\/(?:text-prosody|ipa-default-poses))/.test(path)) engineRequests.push(path);
    });
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      if (!path.includes('/browser-models/')) return;
      const filename = path.split('/').at(-1).replace(/-[0-9a-f]{16}\..*$/, '');
      modelResponses.set(filename, response.status());
    });
    await page.addInitScript(() => {
      sessionStorage.setItem('vf.webOfflineNotice.dismissed.v1', '1');
      localStorage.setItem('vc.onboarding.v1', JSON.stringify({ autoEnabled: false, completedPages: {} }));
      localStorage.setItem('vocalcut.voice-renderer.v1', 'neural');
      localStorage.setItem('vocalcut.synthesis-ipa-pose.v2', 'model');
      localStorage.setItem('vocalcut.unmarked-ipa-pitch.v1', 'natural');
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (globalThis.qaCapture && this.buffer) {
          const samples = this.buffer.getChannelData(0);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
          if (samples.length >= 4800 && Number.isFinite(peak) && peak > 1e-5) {
            globalThis.qaAudio = { samples: Array.from(samples), rate: this.buffer.sampleRate, peak };
          }
        }
        return start.apply(this, args);
      };
    });
    await page.goto(options['base-url'], { waitUntil: 'domcontentloaded' });
    await page.locator('[data-tool-id="main"]').click({ timeout: 45_000 });
    await page.evaluate(() => {
      globalThis.qaToasts = [];
      new MutationObserver(() => {
        for (const item of document.querySelectorAll('.vc-toast-msg')) {
          if (!globalThis.qaToasts.includes(item.textContent)) globalThis.qaToasts.push(item.textContent);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    const input = page.locator('.rm-g2p-inp');
    const compile = page.getByRole('button', { name: '编译入轨', exact: true });
    const play = page.getByRole('button', { name: '播放标注时间轴' });
    for (const test of cases) {
      await page.evaluate(() => { globalThis.qaToasts = []; globalThis.qaCapture = false; globalThis.qaAudio = undefined; });
      await input.fill(test.text);
      const compileStart = performance.now();
      await compile.click();
      await compile.waitFor({ timeout: 90_000 });
      const compileMs = Math.round(performance.now() - compileStart);
      await page.evaluate(() => { globalThis.qaCapture = true; });
      const playStart = performance.now();
      await play.click();
      await page.waitForFunction(() => Boolean(globalThis.qaAudio), undefined, { timeout: 90_000 });
      const { audio, toasts } = await page.evaluate(() => ({ audio: globalThis.qaAudio, toasts: globalThis.qaToasts }));
      assert.equal(audio.rate, 48_000, test.id + ': sample rate');
      assert.ok(audio.samples.every(Number.isFinite), test.id + ': invalid audio samples');
      assert.ok(toasts.some((message) => /编译入|编译.*音节|Text2Prosody-Lite.*音节/.test(message)), test.id + ': no compile confirmation');
      assert.ok(!toasts.some((message) => /回退|已切回/.test(message)), test.id + ': ' + toasts.join(' / '));
      if (test.id === 'voqs') assert.ok(toasts.some((message) => /VoQS 锚点/.test(message)), 'VoQS annotations were not compiled');
      saveAudio(test.id, audio);
      console.log(JSON.stringify({
        case: test.id, compileMs, playMs: Math.round(performance.now() - playStart),
        samples: audio.samples.length, sampleRateHz: audio.rate, peak: audio.peak,
      }));
      await play.waitFor({ timeout: 20_000 });
    }
    assert.deepEqual(engineRequests, [], 'UI requested a desktop synthesis API');
    for (const model of ['Text2Prosody-Lite', 'IPA2Tract-Lite', 'Tract2Vox-Lite']) {
      assert.equal(modelResponses.get(model), 200, model + ': not served by the web-local build');
    }
  } catch (error) {
    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      const toasts = await page.evaluate(() => globalThis.qaToasts ?? []).catch(() => []);
      if (toasts.length) console.error('UI: ' + toasts.join(' / '));
    }
    throw error;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

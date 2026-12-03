/**
 * Compare browser SwiftF0 WASM with the desktop engine on the same PCM.
 * Run at the repository root with an installed Playwright module.
 *
 * node scripts/check-browser-pitch-parity.mjs --python <engine-python> \
 *   --chromium <chrome-or-edge> [--playwright-module <playwright/index.mjs>]
 *
 * Duration, frame count and the voiced mask must match exactly. Voiced Hz
 * values may differ by one output cent (0.01 Hz) due to CPU/WASM arithmetic.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const { values: args } = parseArgs({
  options: {
    python: { type: 'string' },
    chromium: { type: 'string' },
    'playwright-module': { type: 'string' },
    help: { type: 'boolean' },
  },
});
if (args.help || !args.python || !args.chromium) {
  console.log('Usage: node scripts/check-browser-pitch-parity.mjs --python <engine-python> --chromium <chrome-or-edge> [--playwright-module <playwright/index.mjs>]');
  process.exit(args.help ? 0 : 2);
}

const root = '/_swift_verify_/';
const moduleId = 'virtual:swift-pitch-verifier';
const pitchFile = resolve('src/data/browser-swift-pitch.ts').replaceAll('\\', '/');
const hzTolerance = 0.01 + 1e-9;
const cases = [
  { name: '20 ms minimum', length: 320, kind: 'tone' },
  { name: '1 s silence', length: 16000, kind: 'silence' },
  { name: '1 s plus partial hop', length: 16231, kind: 'tone' },
  { name: '30 s exact chunk', length: 480000, kind: 'sections' },
  { name: '30 s chunk plus edge', length: 480911, kind: 'sections' },
  { name: '120 s maximum', length: 1920000, kind: 'sections' },
];

function fixture(length, kind) {
  const pcm = new Int16Array(length);
  if (kind === 'silence') return pcm;
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const time = i / 16000;
    if (kind === 'sections' && Math.floor(time) % 7 === 4) continue;
    const hz = kind === 'sections' ? 125 + 140 * (1 + Math.sin(time * 2)) / 2 : 220;
    phase += 2 * Math.PI * hz / 16000;
    const amplitude = kind === 'sections' && Math.floor(time) % 11 === 3 ? 120 : 12000;
    pcm[i] = Math.round(amplitude * (0.78 * Math.sin(phase) + 0.22 * Math.sin(phase * 2)));
  }
  return pcm;
}

async function browserBuild() {
  const bundle = await build({
    configFile: false,
    base: root,
    publicDir: false,
    logLevel: 'warn',
    plugins: [{
      name: 'swift-parity-entry',
      resolveId(id) { if (id === moduleId) return '\0' + id; },
      load(id) {
        if (id !== '\0' + moduleId) return;
        return "import { browserSwiftPitch } from " + JSON.stringify(pitchFile)
          + '; globalThis.compute = browserSwiftPitch; globalThis.fixture = ' + fixture.toString();
      },
    }],
    build: { write: false, rollupOptions: { input: moduleId } },
  });
  return {
    files: new Map(bundle.output.map((asset) => [asset.fileName, asset.type === 'asset' ? asset.source : asset.code])),
    entry: bundle.output.find((asset) => asset.type === 'chunk' && asset.isEntry).fileName,
  };
}

function desktopResults() {
  const code = [
    'import sys,json',
    'sys.path.insert(0,"engine")',
    'import swift_pitch',
    'cases=json.load(sys.stdin)',
    'print(json.dumps([swift_pitch.extract({"pcm16le":item}) for item in cases]))',
  ].join('\n');
  const child = spawn(args.python, ['-B', '-X', 'utf8', '-c', code], { windowsHide: true });
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || 'Desktop runner exited with code ' + code));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(error);
      }
    });
    const inputs = cases.map(({ length, kind }) => Buffer.from(fixture(length, kind).buffer).toString('base64'));
    child.stdin.end(JSON.stringify(inputs));
  });
}

async function browserResults() {
  const playwright = args['playwright-module']
    ? await import(pathToFileURL(resolve(args['playwright-module'])).href)
    : await import('playwright');
  const { files, entry } = await browserBuild();
  const requests = new Set();
  const mime = {
    js: 'application/javascript',
    mjs: 'application/javascript',
    wasm: 'application/wasm',
    onnx: 'application/octet-stream',
  };
  let failFirstModelRequest = true;
  const server = createServer((req, res) => {
    requests.add(req.url);
    if (req.url === root) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end('<!doctype html><script type=module src="' + root + entry + '"></script>');
      return;
    }
    const path = req.url?.startsWith(root) ? req.url.slice(root.length) : '';
    const data = files.get(path);
    if (!data) {
      res.writeHead(404).end();
      return;
    }
    if (path.endsWith('.onnx') && failFirstModelRequest) {
      failFirstModelRequest = false;
      res.writeHead(503, { 'cache-control': 'no-store' }).end();
      return;
    }
    res.setHeader('content-type', mime[path.split('.').pop()] ?? 'application/octet-stream');
    res.end(data);
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  const address = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await playwright.chromium.launch({ executablePath: args.chromium, headless: true });
    const context = await browser.newContext();
    const offsite = [];
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (new URL(url).origin === address) return route.continue();
      offsite.push(url);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(address + root);
    await page.waitForFunction(() => Boolean(globalThis.compute));
    const results = await page.evaluate(async (cases) => {
      const invalid = await Promise.all([319, 1920001].map(async (length) => {
        try {
          await globalThis.compute(new Int16Array(length));
          return false;
        } catch (error) {
          return error instanceof RangeError;
        }
      }));
      if (invalid.includes(false)) throw new Error('SwiftF0 accepted invalid recording duration');
      let modelLoadRejected = false;
      try {
        await globalThis.compute(new Int16Array(320));
      } catch {
        modelLoadRejected = true;
      }
      if (!modelLoadRejected) throw new Error('SwiftF0 did not report model load failure');
      const results = [];
      for (const { name, length, kind } of cases) {
        const pcm = globalThis.fixture(length, kind);
        const start = performance.now();
        const result = await globalThis.compute(pcm);
        if (pcm.length !== length) throw new Error('SwiftF0 detached its input buffer');
        results.push({ name, ms: Math.round(performance.now() - start), ...result });
      }
      return results;
    }, cases);
    assert.equal(failFirstModelRequest, false, 'Test did not exercise a model load failure');
    assert.deepEqual(offsite, [], 'Model requested resources from another origin');
    assert.ok([...requests].every((url) => url.startsWith(root)), 'Resource path lost Vite base prefix');
    console.log('Browser requested ' + [...requests].join(', '));
    return results;
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}

const [browser, desktop] = await Promise.all([browserResults(), desktopResults()]);
for (const [i, actual] of browser.entries()) {
  const base = desktop[i];
  assert.equal(actual.duration, base.duration, actual.name + ': duration');
  assert.equal(actual.hz.length, base.hz.length, actual.name + ': frame count');
  let voiced = 0;
  let roundedDifferences = 0;
  let maxHzError = 0;
  for (const [frame, value] of actual.hz.entries()) {
    const expected = base.hz[frame];
    assert.equal(value === null, expected === null, actual.name + ': voiced mask frame ' + frame);
    if (value === null) continue;
    voiced++;
    if (value !== expected) roundedDifferences++;
    maxHzError = Math.max(maxHzError, Math.abs(value - expected));
  }
  assert.ok(maxHzError <= hzTolerance, actual.name + ': Hz error ' + maxHzError);
  console.log(JSON.stringify({
    case: actual.name, duration: actual.duration, frames: actual.hz.length, voiced,
    roundedDifferences, maxHzError: Number(maxHzError.toFixed(2)), browserMs: actual.ms,
  }));
}

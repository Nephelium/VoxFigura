/*
 * Build with VITE_BASE_URL=/VoxFigura/, then run npm run preview -- --base /VoxFigura/.
 * Requires @playwright/cli 0.1.25 and its Chromium installation.
 * npx --yes --package @playwright/cli@0.1.25 playwright-cli -s=vox-swiftf0 open http://127.0.0.1:4173/VoxFigura/
 * npx --yes --package @playwright/cli@0.1.25 playwright-cli -s=vox-swiftf0 run-code --filename scripts/check-browser-pitch.cjs
 * npx --yes --package @playwright/cli@0.1.25 playwright-cli -s=vox-swiftf0 console warning
 * npx --yes --package @playwright/cli@0.1.25 playwright-cli -s=vox-swiftf0 requests --static
 * npx --yes --package @playwright/cli@0.1.25 playwright-cli -s=vox-swiftf0 close
 */
(async (page) => {
  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function wavFile(name, frequencyHz) {
    const rateHz = 16000;
    const sampleCount = 2 * rateHz;
    const silentSamples = 0.2 * rateHz;
    const fadeSamples = 0.015 * rateHz;
    const dataBytes = sampleCount * 2;
    const buffer = Buffer.alloc(44 + dataBytes);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WAVEfmt ', 8);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(rateHz, 24);
    buffer.writeUInt32LE(rateHz * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(dataBytes, 40);
    if (frequencyHz) {
      for (let index = silentSamples; index < sampleCount - silentSamples; index++) {
        const phase = 2 * Math.PI * frequencyHz * index / rateHz;
        const envelope = Math.min(fadeSamples, index - silentSamples, sampleCount - silentSamples - index) / fadeSamples;
        const signal = 0.42 * Math.sin(phase) + 0.24 * Math.sin(2 * phase)
          + 0.10 * Math.sin(3 * phase) + 0.05 * Math.sin(4 * phase);
        buffer.writeInt16LE(Math.round(signal * envelope * 32767), 44 + 2 * index);
      }
    }
    return { name, mimeType: 'audio/wav', buffer };
  }

  const base = new URL(page.url());
  check(base.pathname.endsWith('/VoxFigura/'), `Expected a fresh Pages preview at /VoxFigura/, received ${base.href}`);
  const dialog = page.getByRole('dialog', { name: '网页版功能说明' });
  const enterWeb = dialog.getByRole('button', { name: '进入网页版' });
  const guide = page.getByRole('button', { name: '不再自动弹出' });
  await enterWeb.click({ timeout: 15000 });
  const guideVisible = await guide.waitFor({ timeout: 1500 }).then(() => true, () => false);
  if (guideVisible) await guide.click();
  await page.getByRole('complementary', { name: '工作台导航' })
    .getByRole('button', { name: '发音字典管理', exact: true }).click();
  await page.getByRole('button', { name: /^广州粤语.*内置$/ }).click();
  await page.getByRole('button', { name: '采录', exact: true }).click();
  await page.getByText('首次提取会下载模型，录音在本机处理', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'DPDFNet 降噪 关', exact: true }).waitFor();

  const audioInput = page.locator('input[type="file"][accept="audio/*"]');
  const textInput = page.getByPlaceholder('录音字词，可输入单字、双字或短语');
  const summary = page.locator('.dia-f0-note').filter({ hasText: /提取 F0|SwiftF0 · .*有声帧/ });
  const plot = page.locator('svg[aria-label="手绘合成基频"]');
  const curve = plot.locator('path');
  const pitchResource = /(?:swift-f0-.*\.onnx|ort-wasm-.*\.wasm)$/;
  const preload = await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => entry.name));
  check(!preload.some((url) => pitchResource.test(new URL(url).pathname)), 'SwiftF0 model or WASM loaded before analysis');

  const requests = [];
  const resources = [];
  const context = page.context();
  const onRequest = (request) => requests.push({ method: request.method(), url: request.url() });
  const onResponse = (response) => {
    const url = new URL(response.url());
    if (pitchResource.test(url.pathname)) resources.push({ url: url.href, status: response.status() });
  };
  context.on('request', onRequest);
  context.on('response', onResponse);

  try {
    // Reference ranges and frame indices are from engine/swift_pitch.py::extract
    // on the same PCM waveform. UI ranges are rounded to integer Hz.
    const fixtures = [
      { name: 'voiced-180hz.wav', text: '甲', frequencyHz: 180, expectedRangeHz: [178, 180] },
      { name: 'voiced-240hz.wav', text: '乙', frequencyHz: 240, expectedRangeHz: [238, 242] },
      { name: 'silence.wav', text: '静音', frequencyHz: 0 },
    ];
    const results = [];
    for (const fixture of fixtures) {
      await textInput.fill(fixture.text);
      await audioInput.setInputFiles(wavFile(fixture.name, fixture.frequencyHz));
      await page.getByRole('button', { name: `${fixture.text} · 查看基频`, exact: true }).waitFor({ timeout: 45000 });
      const message = await summary.innerText();
      const path = await curve.getAttribute('d');
      if (!fixture.frequencyHz) {
        check(message.includes('静音 · SwiftF0 · 0 个有声帧'), `${fixture.name}: unexpected summary ${message}`);
        await page.getByText(/SwiftF0 未检出有声帧/).waitFor({ timeout: 5000 });
        check(path === '', `${fixture.name}: unexpected pitch curve`);
        results.push({ file: fixture.name, voicedFrames: 0 });
        continue;
      }

      const match = message.match(/提取 F0 (\d+)–(\d+) Hz/);
      check(match, `${fixture.name}: unexpected summary ${message}`);
      const rangeHz = match.slice(1).map(Number);
      check(rangeHz.every((hz, index) => Math.abs(hz - fixture.expectedRangeHz[index]) <= 1),
        `${fixture.name}: ${rangeHz.join('–')} Hz differs from Python reference ${fixture.expectedRangeHz.join('–')} Hz`);
      const points = [...path.matchAll(/[ML] ([\d.]+),([\d.]+)/g)];
      check(points.length === 80, `${fixture.name}: expected 80 voiced frames, received ${points.length}`);
      const xStart = 12;
      const xEnd = await plot.locator('rect').count() ? 174 : 288;
      const frameIndexAt = (x) => Math.round((Number(x) - xStart) / (xEnd - xStart) * 100 - 0.5);
      const firstVoiceIndex = frameIndexAt(points[0][1]);
      const lastVoiceIndex = frameIndexAt(points.at(-1)[1]);
      check(firstVoiceIndex === 10 && lastVoiceIndex === 89,
        `${fixture.name}: expected voiced indices 10–89 on the 20 ms grid, received ${firstVoiceIndex}–${lastVoiceIndex}`);
      results.push({ file: fixture.name, voicedFrames: points.length, rangeHz, firstVoiceIndex, lastVoiceIndex });
    }

    const posts = requests.filter(({ method }) => method === 'POST');
    check(posts.length === 0, `Unexpected POST during audio analysis: ${posts.map(({ url }) => url).join(', ')}`);
    for (const extension of ['.onnx', '.wasm']) {
      const matches = resources.filter(({ url }) => new URL(url).pathname.endsWith(extension));
      check(matches.length === 1, `Expected a single ${extension} download, received ${JSON.stringify(matches)}`);
      const [resource] = matches;
      const url = new URL(resource.url);
      check(resource.status === 200 && url.origin === base.origin && url.pathname.startsWith(base.pathname),
        `Pitch asset failed under the Pages subpath: ${JSON.stringify(resource)}`);
    }
    return { page: base.href, results, resources, posts: posts.length };
  } finally {
    context.off('request', onRequest);
    context.off('response', onResponse);
  }
})

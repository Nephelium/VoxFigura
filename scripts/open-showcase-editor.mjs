import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.SHOWCASE_EDITOR_PORT || 5174);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const EDITOR_URL = `${BASE_URL}/showcase-editor`;
const HEALTH_URL = `${BASE_URL}/api/dev/curated-showcase`;
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

async function isEditorReady() {
  try {
    const resp = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(1200) });
    if (!resp.ok) return false;
    const json = await resp.json();
    return Boolean(json && json.ok);
  } catch {
    return false;
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.unref();
}

async function waitForReady(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isEditorReady()) return true;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

async function main() {
  if (await isEditorReady()) {
    console.log(`检测到开发服务已运行，正在打开编辑器：${EDITOR_URL}`);
    openBrowser(EDITOR_URL);
    return;
  }

  console.log(`正在启动本地开发服务（${BASE_URL}）并打开内置示例编辑器…`);
  const viteBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const child = spawn(viteBin, ['vite', '--mode', 'hackathon', '--port', String(PORT)], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  const forwardSignal = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });

  const ready = await waitForReady();
  if (ready) {
    console.log(`\n内置示例编辑器已就绪：${EDITOR_URL}\n按 Ctrl+C 可关闭本次本地编辑服务。\n`);
    openBrowser(EDITOR_URL);
  } else {
    console.warn(`等待开发服务就绪超时，请稍后手动打开：${EDITOR_URL}`);
  }
}

void main();

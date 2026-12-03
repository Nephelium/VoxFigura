import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { build } from 'vite';

const [mode, ...args] = process.argv.slice(2);
if (!['web', 'web-local', 'public', 'hackathon', 'hackathon-web'].includes(mode) ||
    (args.length && (args.length !== 2 || args[0] !== '--outDir' || !args[1]))) {
  throw new Error('用法：build-edition.mjs <web|web-local|public|hackathon|hackathon-web> [--outDir 目录]');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const customOutput = args[1] && resolve(args[1]);
if (customOutput && existsSync(customOutput) && readdirSync(customOutput).length) {
  throw new Error('自定义输出目录已有文件，请指定空目录，以免覆盖其他工程。');
}
let output;
await build({
  root, mode,
  build: customOutput ? { outDir: customOutput } : {},
  plugins: [{
    name: 'edition-output-path',
    configResolved(config) { output = resolve(config.root, config.build.outDir); },
  }],
});
function check(script, args) {
  const run = spawnSync(process.execPath, [resolve(root, 'scripts', script), ...args], { cwd: root, stdio: 'inherit' });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}
check('check-edition.mjs', [mode.startsWith('hackathon') ? 'hackathon' : 'public', output]);
if (mode === 'web' || mode === 'web-local' || mode === 'hackathon-web') check('check-web-model.mjs', [output, mode]);

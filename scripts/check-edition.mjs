import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const edition = process.argv[2] || 'public';
if (edition !== 'public') throw new Error('Only the open-source public edition is supported.');
const output = process.argv[3] ? resolve(process.argv[3]) : fileURLToPath(new URL('../dist-public/', import.meta.url));
const textFormats = new Set(['.html', '.js', '.mjs', '.json', '.css', '.svg', '.txt', '.dict']);
const brand = /知乎探索|刘看山|kanshan|zhida[-_]|zhihu/i;
const zhihuCredentialLeak = /X-Zhihu-BYOK-Secret|zhihu-keyword|ZHIHU_ACCESS_SECRET|ZHIHU_OAUTH_APP_ID|ZHIHU_OAUTH_APP_KEY|ZHIHU_OAUTH_REDIRECT_URI|ZHIHU_OAUTH_POST_LOGIN_URL|ZHIHU_OAUTH_COOKIE_PATH|zhihu_search|zhihu-author-identity|developer\.zhihu\.com|openapi\.zhihu\.com/i;
const explorationBundle = /(?:ExploreLabView|ExploreExport|ExploreZhihuPanel|KanshanCompanion)-/;
const contestServerLeak = /\b(?:contest-routes|hosted-zhihu|repo-knowledge|zhihu-cli|zhihu-author-defaults|zhihu-oauth)\.mjs\b/i;

const cardFiles = new Set();
const problems = [];
let fileCount = 0;

async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      await inspect(file);
      continue;
    }
    fileCount++;
    const name = relative(output, file).replaceAll('\\', '/');
    const content = textFormats.has(extname(name)) ? await readFile(file, 'utf8') : '';
    if (name.startsWith('assets/CardHeaderButton-') && name.endsWith('.js')) cardFiles.add('card-entry');
    if (
      content.includes('/api/explore/card-job') ||
      (name.startsWith('assets/browser-card-encoder-') && name.endsWith('.js'))
    ) {
      cardFiles.add('card-encoding');
    }
    if (
      name.startsWith('assets/kanshan/') ||
      explorationBundle.test(name) ||
      brand.test(name)
    ) {
      problems.push(name);
    }
    if (
      /\/api\/(?:zhihu\/|explore\/repo-)|\/assets\/kanshan\//.test(content) ||
      /知乎探索|刘看山|kanshan|vocalcut\.hackathon\.zhihuNickname/i.test(content) ||
      zhihuCredentialLeak.test(content) ||
      contestServerLeak.test(content)
    ) {
      problems.push(name);
    }
  }
}

await inspect(output);
if (!fileCount) throw new Error('Empty build output.');
for (const name of ['card-entry', 'card-encoding']) {
  if (!cardFiles.has(name)) problems.push('missing ' + name);
}
if (problems.length) throw new Error('Edition check failed: ' + problems.join(', '));
console.log('Verified public edition (' + fileCount + ' files).');

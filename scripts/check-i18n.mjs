import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const ALLOWLIST_PATH = join(ROOT, 'scripts', 'i18n-allowlist.json');
const PUBLISH_ALLOWLIST_PATH = join(ROOT, 'scripts', 'publish-allowlist.json');

const APP_LOCALES = ['zh-CN', 'en', 'ja'];
const APP_NAMESPACES = ['core', 'research', 'studio', 'explore', 'card', 'ai', 'prose'];
const STUB_RE = /\b(TODO|TBD|FIXME|TRANSLATE_ME)\b|^\[(EN|JA|ZH)\]/i;
const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_]*|[0-9]+)\}/g;
const HAN_RE = /[\u4E00-\u9FFF]/;
const CJK_UI_RE = /[\u3400-\u9FFF\u3040-\u30FF]/;
// High-confidence Simplified-Chinese-only characters absent from standard Japanese Joyo/Jinmeiyo UI copy.
const SIMPLIFIED_ONLY_RE = /[这们请选设录导频键档显删闭载输换览错败钮页项仅备获编编辑栏标图语词读调压为从让给该]/;

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function extractPlaceholders(text) {
  const found = new Set();
  for (const m of String(text).matchAll(PLACEHOLDER_RE)) {
    found.add(m[1]);
  }
  return [...found].sort();
}

function parseTsLocaleFile(filePath) {
  const sourceText = readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const result = {};

  function unwrapObjectLiteral(expr) {
    if (!expr) return null;
    if (ts.isObjectLiteralExpression(expr)) return expr;
    if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isParenthesizedExpression(expr)) {
      return unwrapObjectLiteral(expr.expression);
    }
    return null;
  }

  const vars = new Map();
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const obj = unwrapObjectLiteral(decl.initializer);
          if (obj) vars.set(decl.name.text, obj);
        }
      }
    }
  }

  let targetObj = null;
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const expr = stmt.expression;
      if (ts.isIdentifier(expr) && vars.has(expr.text)) {
        targetObj = vars.get(expr.text);
      } else {
        targetObj = unwrapObjectLiteral(expr);
      }
    }
  }

  if (!targetObj) return result;
  for (const prop of targetObj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    let key = null;
    if (ts.isStringLiteral(prop.name) || ts.isNoSubstitutionTemplateLiteral(prop.name) || ts.isIdentifier(prop.name)) {
      key = prop.name.text;
    }
    if (key === null) continue;
    const init = prop.initializer;
    if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
      result[key] = init.text;
    }
  }
  return result;
}

function keyMatchesAllow(key, exactList = [], prefixList = []) {
  if (exactList.includes(key)) return true;
  return prefixList.some(prefix => key.startsWith(prefix));
}

function compareCatalogTriple(label, zhMap, enMap, jaMap, allowlist) {
  const errors = [];
  const zhKeys = Object.keys(zhMap);
  const enKeys = Object.keys(enMap);
  const jaKeys = Object.keys(jaMap);
  const zhSet = new Set(zhKeys);
  const enSet = new Set(enKeys);
  const jaSet = new Set(jaKeys);

  for (const k of zhKeys) {
    if (!enSet.has(k)) errors.push(`[${label}] Missing key in en: ${k}`);
    if (!jaSet.has(k)) errors.push(`[${label}] Missing key in ja: ${k}`);
  }
  for (const k of enKeys) {
    if (!zhSet.has(k)) errors.push(`[${label}] Extra key in en not in zh-CN: ${k}`);
  }
  for (const k of jaKeys) {
    if (!zhSet.has(k)) errors.push(`[${label}] Extra key in ja not in zh-CN: ${k}`);
  }

  for (const k of zhKeys) {
    const z = zhMap[k];
    const e = enMap[k];
    const j = jaMap[k];
    for (const [loc, val] of [['zh-CN', z], ['en', e], ['ja', j]]) {
      if (val === undefined) continue;
      if (typeof val !== 'string' || !val.trim()) {
        errors.push(`[${label}] Empty value in ${loc}: ${k}`);
        continue;
      }
      if (STUB_RE.test(val)) {
        errors.push(`[${label}] Stub placeholder in ${loc}: ${k} => ${val}`);
      }
    }
    if (typeof z === 'string' && typeof e === 'string') {
      const pz = extractPlaceholders(z).join(',');
      const pe = extractPlaceholders(e).join(',');
      if (pz !== pe) errors.push(`[${label}] Placeholder mismatch zh-CN vs en on ${k}: {${pz}} vs {${pe}}`);
      if (HAN_RE.test(e) && !keyMatchesAllow(k, allowlist.enHanAllowedKeys, allowlist.enHanAllowedKeyPrefixes)) {
        // Allow intentional quoted specimens/autonyms
        const stripped = (allowlist.allowedLiteralSnippets || []).reduce((acc, s) => acc.replaceAll(s, ''), e);
        if (HAN_RE.test(stripped)) {
          errors.push(`[${label}] Unexpected Han character in en value for ${k}: ${e.slice(0, 80)}`);
        }
      }
    }
    if (typeof z === 'string' && typeof j === 'string') {
      const pz = extractPlaceholders(z).join(',');
      const pj = extractPlaceholders(j).join(',');
      if (pz !== pj) errors.push(`[${label}] Placeholder mismatch zh-CN vs ja on ${k}: {${pz}} vs {${pj}}`);
      if (SIMPLIFIED_ONLY_RE.test(j) && !keyMatchesAllow(k, allowlist.jaSimplifiedAllowedKeys, allowlist.jaSimplifiedAllowedKeyPrefixes)) {
        const stripped = (allowlist.allowedLiteralSnippets || []).reduce((acc, s) => acc.replaceAll(s, ''), j);
        if (SIMPLIFIED_ONLY_RE.test(stripped)) {
          errors.push(`[${label}] Possible Simplified-Chinese-only character leak in ja for ${k}: ${j.slice(0, 80)}`);
        }
      }
    }
  }
  return { errors, count: zhKeys.length };
}

export function checkAppLocales(allowlist = loadJson(ALLOWLIST_PATH)) {
  const errors = [];
  let totalKeys = 0;
  for (const ns of APP_NAMESPACES) {
    const maps = {};
    for (const loc of APP_LOCALES) {
      const filePath = join(ROOT, 'src', 'i18n', 'locales', loc, `${ns}.ts`);
      if (!existsSync(filePath)) {
        errors.push(`[app:${ns}] Missing locale file: ${relative(ROOT, filePath)}`);
        continue;
      }
      maps[loc] = parseTsLocaleFile(filePath);
    }
    if (maps['zh-CN'] && maps.en && maps.ja) {
      const res = compareCatalogTriple(`app:${ns}`, maps['zh-CN'], maps.en, maps.ja, allowlist);
      errors.push(...res.errors);
      totalKeys += res.count;
    }
  }
  return { ok: errors.length === 0, errors, totalKeys };
}

export function checkWebsiteLocales(allowlist = loadJson(ALLOWLIST_PATH)) {
  const errors = [];
  const localeDir = join(ROOT, 'website', 'editions', 'locales');
  const zhPath = join(localeDir, 'zh-CN.json');
  const enPath = join(localeDir, 'en.json');
  const jaPath = join(localeDir, 'ja.json');
  const hasAny = existsSync(zhPath) || existsSync(enPath) || existsSync(jaPath);

  if (!hasAny) {
    if (allowlist.ratchet?.requireWebsiteLocales) {
      errors.push('[website] Missing website/editions/locales/{zh-CN,en,ja}.json');
    }
    return { ok: errors.length === 0, errors, totalKeys: 0 };
  }

  for (const p of [zhPath, enPath, jaPath]) {
    if (!existsSync(p)) errors.push(`[website] Missing locale JSON: ${relative(ROOT, p)}`);
  }
  if (errors.length > 0) return { ok: false, errors, totalKeys: 0 };

  const zhMap = loadJson(zhPath);
  const enMap = loadJson(enPath);
  const jaMap = loadJson(jaPath);
  const res = compareCatalogTriple('website', zhMap, enMap, jaMap, allowlist);
  errors.push(...res.errors);

  // Verify every data-i18n / data-i18n-html / data-i18n-attr key in website HTML exists in zh-CN
  const htmlFiles = [
    join(ROOT, 'website', 'index.html'),
    join(ROOT, 'website', 'credits', 'index.html'),
  ].filter(existsSync);

  for (const htmlFile of htmlFiles) {
    const html = readFileSync(htmlFile, 'utf8');
    const rel = relative(ROOT, htmlFile).replace(/\\/g, '/');
    for (const m of html.matchAll(/\bdata-i18n(?:-html)?="([^"]+)"/g)) {
      const key = m[1].trim();
      if (key && !Object.prototype.hasOwnProperty.call(zhMap, key)) {
        errors.push(`[website] Missing data-i18n key "${key}" referenced in ${rel}`);
      }
    }
    for (const m of html.matchAll(/\bdata-i18n-attr="([^"]+)"/g)) {
      for (const pair of m[1].split(';')) {
        const idx = pair.indexOf(':');
        if (idx <= 0) continue;
        const key = pair.slice(idx + 1).trim();
        if (key && !Object.prototype.hasOwnProperty.call(zhMap, key)) {
          errors.push(`[website] Missing data-i18n-attr key "${key}" referenced in ${rel}`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, totalKeys: res.count };
}

export async function checkVocalTractViewMirror() {
  const errors = [];
  const pkgDir = join(ROOT, 'packages', 'vocal-tract-view');
  const pubDir = join(ROOT, 'public', 'vocal-tract');
  const mirrorFiles = [
    'i18n.mjs',
    'embed.mjs',
    'locales/zh-CN.mjs',
    'locales/en.mjs',
    'locales/ja.mjs',
    'locales/loaders.mjs',
  ];

  for (const rel of mirrorFiles) {
    const a = join(pkgDir, rel);
    const b = join(pubDir, rel);
    if (!existsSync(a)) {
      errors.push(`[vocal-tract-view] Missing source file: packages/vocal-tract-view/${rel}`);
      continue;
    }
    if (!existsSync(b)) {
      errors.push(`[vocal-tract-view] Missing public mirror: public/vocal-tract/${rel}`);
      continue;
    }
    if (sha256(a) !== sha256(b)) {
      errors.push(`[vocal-tract-view] Mirror drift between packages/vocal-tract-view/${rel} and public/vocal-tract/${rel}`);
    }
  }

  try {
    const [zhMod, enMod, jaMod] = await Promise.all([
      import(pathToFileURL(join(pkgDir, 'locales', 'zh-CN.mjs')).href),
      import(pathToFileURL(join(pkgDir, 'locales', 'en.mjs')).href),
      import(pathToFileURL(join(pkgDir, 'locales', 'ja.mjs')).href),
    ]);
    const zhKeys = Object.keys(zhMod.default);
    const enSet = new Set(Object.keys(enMod.default));
    const jaSet = new Set(Object.keys(jaMod.default));
    for (const k of zhKeys) {
      if (!enSet.has(k)) errors.push(`[vocal-tract-view] Missing key in en.mjs: ${k}`);
      if (!jaSet.has(k)) errors.push(`[vocal-tract-view] Missing key in ja.mjs: ${k}`);
    }
    if (Object.keys(enMod.default).length !== zhKeys.length) {
      errors.push(`[vocal-tract-view] Key count mismatch zh-CN(${zhKeys.length}) vs en(${Object.keys(enMod.default).length})`);
    }
    if (Object.keys(jaMod.default).length !== zhKeys.length) {
      errors.push(`[vocal-tract-view] Key count mismatch zh-CN(${zhKeys.length}) vs ja(${Object.keys(jaMod.default).length})`);
    }
  } catch (err) {
    errors.push(`[vocal-tract-view] Failed loading locale modules: ${err?.message ?? String(err)}`);
  }

  return { ok: errors.length === 0, errors };
}

export function checkReadmeParity(allowlist = loadJson(ALLOWLIST_PATH)) {
  const errors = [];
  const pkg = loadJson(join(ROOT, 'package.json'));
  const publishAllowlist = loadJson(PUBLISH_ALLOWLIST_PATH);
  const blockedPatterns = (publishAllowlist.blockedPathPatterns || []).map(p => new RegExp(p));

  const readmeEn = join(ROOT, 'README.md');
  const readmeZh = join(ROOT, 'README.zh-CN.md');
  const readmeJa = join(ROOT, 'README.ja.md');
  const hasTrilingual = existsSync(readmeZh) || existsSync(readmeJa);

  if (!hasTrilingual) {
    if (allowlist.ratchet?.requireTrilingualReadmes) {
      errors.push('[readme] Missing README.zh-CN.md and README.ja.md');
    }
    return { ok: errors.length === 0, errors };
  }

  const files = [
    ['README.md', readmeEn],
    ['README.zh-CN.md', readmeZh],
    ['README.ja.md', readmeJa],
  ];

  const h2Counts = {};
  for (const [name, p] of files) {
    if (!existsSync(p)) {
      errors.push(`[readme] Missing required file: ${name}`);
      continue;
    }
    const text = readFileSync(p, 'utf8');
    // Check version match with package.json
    if (!text.includes(pkg.version)) {
      errors.push(`[readme] ${name} does not mention package.json version ${pkg.version}`);
    }
    // Check switcher links
    const otherFiles = files.map(f => f[0]).filter(n => n !== name);
    for (const other of otherFiles) {
      if (!text.includes(`./${other}`) && !text.includes(`(${other})`)) {
        errors.push(`[readme] ${name} is missing language switcher link to ${other}`);
      }
    }
    // Check relative links integrity & publish-guard safety
    for (const m of text.matchAll(/(?:\[[^\]]*\]\(|src=["'])\.?\/([^)"'#?\s]+)/g)) {
      const relTarget = m[1].replace(/^\.\//, '');
      if (/^https?:\/\//i.test(relTarget)) continue;
      const absTarget = resolve(ROOT, relTarget);
      if (!existsSync(absTarget)) {
        errors.push(`[readme] Broken relative link in ${name}: ./${relTarget}`);
      }
      if (blockedPatterns.some(re => re.test(relTarget))) {
        errors.push(`[readme] Blocked/gitignored link in ${name}: ./${relTarget}`);
      }
    }
    // Count H2 sections (outside code fences)
    let inFence = false;
    let h2 = 0;
    for (const line of text.split(/\r?\n/)) {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        continue;
      }
      if (!inFence && /^##\s+/.test(line)) h2 += 1;
    }
    h2Counts[name] = h2;
  }

  const counts = Object.values(h2Counts);
  if (counts.length === 3 && (counts[0] !== counts[1] || counts[0] !== counts[2])) {
    errors.push(`[readme] H2 section count mismatch across trilingual READMEs: ${JSON.stringify(h2Counts)}`);
  }
  return { ok: errors.length === 0, errors };
}

function walkFiles(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
      walkFiles(full, exts, out);
    } else if (exts.includes(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function scanVueTemplateForCjk(filePath, allowlist) {
  const rel = relative(ROOT, filePath).replace(/\\/g, '/');
  if ((allowlist.ignoredTemplatePaths || []).includes(rel)) return [];
  const raw = readFileSync(filePath, 'utf8');
  const start = raw.indexOf('<template>');
  const end = raw.lastIndexOf('</template>');
  if (start < 0 || end <= start) return [];
  const template = raw.slice(start, end);
  const lines = template.split(/\r?\n/);
  const violations = [];
  let skipNext = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes('i18n-ignore-next-line')) {
      skipNext = true;
      continue;
    }
    if (skipNext) {
      skipNext = false;
      continue;
    }
    // Strip HTML comments & mustache expressions {{ ... }}
    const stripped = line
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\{\{[\s\S]*?\}\}/g, '')
      .replace(/:\w[\w-]*="[^"]*"/g, '')
      .replace(/v-[\w:-]+="[^"]*"/g, '')
      .replace(/@[\w.:-]+="[^"]*"/g, '');
    const cleaned = (allowlist.allowedLiteralSnippets || []).reduce((acc, s) => acc.replaceAll(s, ''), stripped);
    if (CJK_UI_RE.test(cleaned)) {
      violations.push(`${rel}:T${i + 1}: ${line.trim().slice(0, 90)}`);
    }
  }
  return violations;
}

export function checkHardcodedUiStrings(allowlist = loadJson(ALLOWLIST_PATH), options = {}) {
  const errors = [];
  const vueFiles = walkFiles(join(ROOT, 'src'), ['.vue']);
  const vueViolations = [];
  for (const f of vueFiles) {
    vueViolations.push(...scanVueTemplateForCjk(f, allowlist));
  }
  const maxVue = options.strict ? 0 : (allowlist.ratchet?.maxVueTemplateViolations ?? 0);
  if (vueViolations.length > maxVue) {
    errors.push(
      `[hardcoded-ui] Found ${vueViolations.length} Vue template lines with raw CJK (ratchet max: ${maxVue}). Sample:\n  ` +
      vueViolations.slice(0, 15).join('\n  '),
    );
  }
  return { ok: errors.length === 0, errors, vueViolationsCount: vueViolations.length };
}

export function checkBuildArtifacts(distDir) {
  const errors = [];
  const abs = resolve(ROOT, distDir);
  if (!existsSync(abs)) {
    return { ok: false, errors: [`[build] Output directory does not exist: ${distDir}`] };
  }
  for (const rel of ['vocal-tract/locales/zh-CN.mjs', 'vocal-tract/locales/en.mjs', 'vocal-tract/locales/ja.mjs', 'vocal-tract/locales/loaders.mjs']) {
    if (!existsSync(join(abs, rel))) {
      errors.push(`[build] Missing vocal-tract locale asset in build output: ${rel}`);
    }
  }
  const assetsDir = join(abs, 'assets');
  if (!existsSync(assetsDir)) {
    errors.push('[build] Missing Vite assets/ directory in build output');
  }
  return { ok: errors.length === 0, errors };
}

function checkStagedDiffForNewCjk(allowlist) {
  const errors = [];
  let diff = '';
  try {
    diff = execFileSync('git', ['diff', '--cached', '-U0', '--', 'src'], { cwd: ROOT, encoding: 'utf8' });
  } catch {
    return { ok: true, errors };
  }
  // Only guard when ratchet is locked to 0
  if ((allowlist.ratchet?.maxVueTemplateViolations ?? 0) > 0) {
    return { ok: true, errors };
  }
  let currentFile = '';
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6);
      continue;
    }
    if (!currentFile.endsWith('.vue')) continue;
    if ((allowlist.ignoredTemplatePaths || []).includes(currentFile)) continue;
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1);
    if (body.includes('i18n-ignore-next-line') || body.trim().startsWith('//') || body.trim().startsWith('<!--')) continue;
    // Flag obvious raw CJK inside template tags
    if (/^\s*<[^!].*>[^<{]*[\u3400-\u9FFF]/.test(body)) {
      errors.push(`[staged-i18n] Raw CJK added in ${currentFile}: ${body.trim().slice(0, 90)}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export async function runAllI18nChecks(options = {}) {
  const allowlist = loadJson(ALLOWLIST_PATH);
  const errors = [];

  const appRes = checkAppLocales(allowlist);
  errors.push(...appRes.errors);

  const webRes = checkWebsiteLocales(allowlist);
  errors.push(...webRes.errors);

  const vtvRes = await checkVocalTractViewMirror();
  errors.push(...vtvRes.errors);

  const readmeRes = checkReadmeParity(allowlist);
  errors.push(...readmeRes.errors);

  const hardcodedRes = checkHardcodedUiStrings(allowlist, options);
  errors.push(...hardcodedRes.errors);

  if (options.staged) {
    const stagedRes = checkStagedDiffForNewCjk(allowlist);
    errors.push(...stagedRes.errors);
  }

  if (options.buildDir) {
    const buildRes = checkBuildArtifacts(options.buildDir);
    errors.push(...buildRes.errors);
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      appKeys: appRes.totalKeys,
      websiteKeys: webRes.totalKeys,
      vueHardcodedCjkLines: hardcodedRes.vueViolationsCount,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const staged = args.includes('--staged');
  const strict = args.includes('--strict');
  const buildIdx = args.indexOf('--build');
  const buildDir = buildIdx >= 0 ? args[buildIdx + 1] : undefined;

  const result = await runAllI18nChecks({ staged, strict, buildDir });
  if (!result.ok) {
    console.error('check-i18n FAILED:');
    for (const err of result.errors) console.error(' - ' + err);
    process.exit(1);
  }
  console.log(
    `check-i18n PASSED (app keys: ${result.stats.appKeys}, website keys: ${result.stats.websiteKeys}, raw Vue CJK lines: ${result.stats.vueHardcodedCjkLines})`,
  );
}

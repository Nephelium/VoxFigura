#!/usr/bin/env node
/**
 * Build-Time Static SEO Generator for VoxFigura Website (zh-CN / en / ja)
 *
 * Usage:
 *   node scripts/build-website-i18n.mjs <targetDir> [--base-url=https://www.phonetictoolbox.com/voxfigura/]
 *
 * Generates:
 *   - Injects hreflang & OG tags into <targetDir>/index.html
 *   - <targetDir>/en/index.html (data-default-lang="en", data-asset-base="../", NO <base> tag)
 *   - <targetDir>/ja/index.html (data-default-lang="ja", data-asset-base="../", NO <base> tag)
 *   - If <targetDir>/credits/index.html exists:
 *       - Injects hreflang & OG tags into <targetDir>/credits/index.html
 *       - <targetDir>/en/credits/index.html (data-default-lang="en", data-asset-base="../../")
 *       - <targetDir>/ja/credits/index.html (data-default-lang="ja", data-asset-base="../../")
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_SITE_ORIGIN = 'https://www.phonetictoolbox.com/voxfigura/';
const SEO_START = '<!-- voxfigura-i18n-seo:start -->';
const SEO_END = '<!-- voxfigura-i18n-seo:end -->';

const LOCALE_META = {
  'zh-CN': { qLang: 'zh', ogLocale: 'zh_CN', endonym: '简体中文', shortLabel: '中文' },
  en: { qLang: 'en', ogLocale: 'en_US', endonym: 'English', shortLabel: 'EN' },
  ja: { qLang: 'ja', ogLocale: 'ja_JP', endonym: '日本語', shortLabel: 'JA' },
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

function parseArgs(argv) {
  let targetDir = null;
  let baseUrl = process.env.SITE_BASE_URL || DEFAULT_SITE_ORIGIN;
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length);
    } else if (!arg.startsWith('-') && !targetDir) {
      targetDir = arg;
    }
  }
  if (!targetDir) {
    console.error('Usage: node scripts/build-website-i18n.mjs <targetDir> [--base-url=<origin>]');
    process.exit(1);
  }
  if (!baseUrl.endsWith('/')) baseUrl += '/';
  return { targetDir: path.resolve(targetDir), baseUrl };
}

function loadLocaleDict(targetDir, locale, extraTemplate, isCredits = false) {
  const candidates = [
    path.join(targetDir, 'editions', 'locales', `${locale}.json`),
    path.join(REPO_ROOT, 'website', 'editions', 'locales', `${locale}.json`),
  ];
  let base = {};
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      base = JSON.parse(fs.readFileSync(p, 'utf8'));
      break;
    }
  }
  if (extraTemplate) {
    const rel = extraTemplate.replace('{lang}', locale).replace(/^\.\//, '');
    const extraCandidates = [
      path.join(targetDir, rel),
      path.join(REPO_ROOT, 'website', rel),
    ];
    for (const ep of extraCandidates) {
      if (fs.existsSync(ep)) {
        const extra = JSON.parse(fs.readFileSync(ep, 'utf8'));
        base = Object.assign({}, base, extra);
        break;
      }
    }
  }
  if (isCredits) {
    const catalogCandidates = [
      path.join(targetDir, 'credits', 'data', 'credits-catalog.json'),
      path.join(REPO_ROOT, 'website', 'credits', 'data', 'credits-catalog.json'),
    ];
    for (const cp of catalogCandidates) {
      if (fs.existsSync(cp)) {
        const cat = JSON.parse(fs.readFileSync(cp, 'utf8'));
        const ui = cat && cat.ui && cat.ui[locale];
        if (ui && typeof ui === 'object') {
          for (const [k, v] of Object.entries(ui)) {
            if (typeof v === 'string') base[k] = v;
          }
        }
        break;
      }
    }
  }
  return base;
}

function setHrefLangParam(href, qLang) {
  const hashIdx = href.indexOf('#');
  const hash = hashIdx >= 0 ? href.slice(hashIdx) : '';
  const beforeHash = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const qIdx = beforeHash.indexOf('?');
  const base = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash;
  const query = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : '';
  const params = new URLSearchParams(query);
  params.set('lang', qLang);
  const qs = params.toString();
  return base + (qs ? `?${qs}` : '') + hash;
}

function updateTagAttribute(openTag, attrName, attrValue) {
  const escaped = escapeAttr(attrValue);
  const re = new RegExp(`(\\s${attrName}\\s*=\\s*)("[^"]*"|'[^']*')`, 'i');
  if (re.test(openTag)) {
    return openTag.replace(re, `$1"${escaped}"`);
  }
  if (openTag.endsWith('/>')) {
    return `${openTag.slice(0, -2)} ${attrName}="${escaped}"/>`;
  }
  return `${openTag.slice(0, -1)} ${attrName}="${escaped}">`;
}

function applyDataI18nAttrs(html, dict) {
  return html.replace(/<([a-zA-Z][\w:-]*)(\s[^>]*?\bdata-(?:credits-)?i18n-attr="([^"]+)"[^>]*)>/g, (full, _tag, _attrs, spec) => {
    let updated = full;
    for (const pair of spec.split(';')) {
      const idx = pair.indexOf(':');
      if (idx <= 0) continue;
      const attr = pair.slice(0, idx).trim();
      const key = pair.slice(idx + 1).trim();
      if (attr && key && Object.prototype.hasOwnProperty.call(dict, key)) {
        updated = updateTagAttribute(updated, attr, dict[key]);
      }
    }
    return updated;
  });
}

function findMatchingCloseIndex(html, tagName, searchStart) {
  const tagRe = new RegExp(`<(\\/)?${tagName}(?=[\\s/>])([^>]*)>`, 'gi');
  tagRe.lastIndex = searchStart;
  let depth = 1;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = Boolean(m[1]);
    const isSelfClosing = !isClose && m[2].trim().endsWith('/');
    if (isSelfClosing) continue;
    if (isClose) {
      depth -= 1;
      if (depth === 0) return m.index;
    } else {
      depth += 1;
    }
  }
  return -1;
}

function applyDataI18nContent(html, dict) {
  const openRe = /<([a-zA-Z][\w:-]*)(\s[^>]*?\bdata-(?:credits-)?i18n(-html)?="([^"]+)"[^>]*)>/g;
  let out = '';
  let cursor = 0;
  let m;
  while ((m = openRe.exec(html)) !== null) {
    const [openTag, tagName, attrs, isHtmlFlag, key] = m;
    if (attrs.trim().endsWith('/')) continue;
    if (!Object.prototype.hasOwnProperty.call(dict, key)) continue;
    const contentStart = m.index + openTag.length;
    const closeIdx = findMatchingCloseIndex(html, tagName, contentStart);
    if (closeIdx < 0) continue;
    out += html.slice(cursor, contentStart);
    out += isHtmlFlag ? String(dict[key]) : escapeHtml(dict[key]);
    cursor = closeIdx;
    openRe.lastIndex = closeIdx;
  }
  out += html.slice(cursor);
  return out;
}

function applyCreditsHeadMeta(html, dict) {
  let out = html;
  if (typeof dict.pageTitle === 'string' && dict.pageTitle) {
    out = out.replace(/(<title\b[^>]*>)([\s\S]*?)(<\/title>)/i, `$1${escapeHtml(dict.pageTitle)}$3`);
  }
  if (typeof dict.metaDescription === 'string' && dict.metaDescription) {
    out = out.replace(/<meta\b[^>]*\bname="description"[^>]*>/i, (tag) =>
      updateTagAttribute(tag, 'content', dict.metaDescription),
    );
  }
  return out;
}

function updateSwitcherMarkup(html, locale) {
  const meta = LOCALE_META[locale];
  if (!meta) return html;
  let out = html;
  out = out.replace(
    /(<span\b[^>]*class="[^"]*\blang-label-full\b[^"]*"[^>]*>)([\s\S]*?)(<\/span>)/g,
    `$1${escapeHtml(meta.endonym)}$3`,
  );
  out = out.replace(
    /(<span\b[^>]*class="[^"]*\blang-label-short\b[^"]*"[^>]*>)([\s\S]*?)(<\/span>)/g,
    `$1${escapeHtml(meta.shortLabel)}$3`,
  );
  out = out.replace(/<button\b[^>]*\bdata-lang-(?:option|choice)="([^"]+)"[^>]*>/g, (tag, optLang) => {
    const isActive = optLang === locale;
    let updated = updateTagAttribute(tag, 'aria-checked', isActive ? 'true' : 'false');
    updated = updated.replace(/\bclass="([^"]*)"/, (_m, cls) => {
      const parts = cls.split(/\s+/).filter((c) => c && c !== 'is-active');
      if (isActive) parts.push('is-active');
      return `class="${parts.join(' ')}"`;
    });
    return updated;
  });
  return out;
}

function rewriteRelativePaths(html, { isCredits, hasCredits, qLang }) {
  return html.replace(/(\b(?:href|src)\s*=\s*")([^"]*)(")/gi, (full, prefix, rawVal, suffix) => {
    const val = rawVal.trim();
    if (!val) return full;

    // External Lisao showcase link -> decorate with ?lang=
    if (/^https?:\/\/www\.phonetictoolbox\.com\/voxfigura\/lisao(?:\/|$|[?#])/i.test(val)) {
      return `${prefix}${setHrefLangParam(val, qLang)}${suffix}`;
    }

    // Leave external URLs, anchors, protocol-relative, data, mailto, root-absolute untouched
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(val)) {
      return full;
    }

    if (!isCredits) {
      // Source: <targetDir>/index.html -> Dest: <targetDir>/<lang>/index.html
      if (/^(?:\.\/)?credits\/(?:$|[?#])/i.test(val)) {
        const clean = val.replace(/^\.\//, '');
        const target = hasCredits ? clean : `../${clean}`;
        return `${prefix}${setHrefLangParam(target, qLang)}${suffix}`;
      }
      if (/^(?:\.\/)?(?:app|lisao)\/(?:$|[?#])/i.test(val)) {
        const clean = val.replace(/^\.\//, '');
        return `${prefix}${setHrefLangParam(`../${clean}`, qLang)}${suffix}`;
      }
      const clean = val.replace(/^\.\//, '');
      return `${prefix}../${clean}${suffix}`;
    }

    // Source: <targetDir>/credits/index.html -> Dest: <targetDir>/<lang>/credits/index.html
    // Home link "../", "../index.html", or "../#section" stays "../..." so it navigates to /<lang>/!
    if (/^\.\.\/(?:index\.html)?(?:$|[?#])/i.test(val)) {
      return `${prefix}${val}${suffix}`;
    }
    if (/^\.\.\/(?:app|lisao)\/(?:$|[?#])/i.test(val)) {
      return `${prefix}${setHrefLangParam(`../${val}`, qLang)}${suffix}`;
    }
    if (/^\.\.\//.test(val)) {
      return `${prefix}../${val}${suffix}`;
    }
    if (/^(?:\.\/)?(?:app|lisao)\/(?:$|[?#])/i.test(val)) {
      const clean = val.replace(/^\.\//, '');
      return `${prefix}${setHrefLangParam(`../../${clean}`, qLang)}${suffix}`;
    }
    const clean = val.replace(/^\.\//, '');
    return `${prefix}../../credits/${clean}${suffix}`;
  });
}

function buildSeoBlock({ baseUrl, pageSubpath, locale, title, description }) {
  const cleanSub = pageSubpath ? `${pageSubpath.replace(/^\/+|\/+$/g, '')}/` : '';
  const urlZh = `${baseUrl}${cleanSub}`;
  const urlEn = `${baseUrl}en/${cleanSub}`;
  const urlJa = `${baseUrl}ja/${cleanSub}`;
  const canonicalUrl = locale === 'en' ? urlEn : locale === 'ja' ? urlJa : urlZh;
  const meta = LOCALE_META[locale];
  const altLocales = Object.entries(LOCALE_META)
    .filter(([code]) => code !== locale)
    .map(([, m]) => `  <meta property="og:locale:alternate" content="${m.ogLocale}">`);

  return [
    `  ${SEO_START}`,
    `  <link rel="canonical" href="${escapeAttr(canonicalUrl)}">`,
    `  <link rel="alternate" hreflang="zh-CN" href="${escapeAttr(urlZh)}">`,
    `  <link rel="alternate" hreflang="en" href="${escapeAttr(urlEn)}">`,
    `  <link rel="alternate" hreflang="ja" href="${escapeAttr(urlJa)}">`,
    `  <link rel="alternate" hreflang="x-default" href="${escapeAttr(urlZh)}">`,
    `  <meta property="og:type" content="website">`,
    `  <meta property="og:site_name" content="VoxFigura">`,
    `  <meta property="og:title" content="${escapeAttr(title)}">`,
    `  <meta property="og:description" content="${escapeAttr(description)}">`,
    `  <meta property="og:url" content="${escapeAttr(canonicalUrl)}">`,
    `  <meta property="og:locale" content="${meta.ogLocale}">`,
    ...altLocales,
    `  ${SEO_END}`,
  ].join('\n');
}

function injectSeoBlock(html, seoBlock) {
  const existingRe = new RegExp(
    `[ \\t]*${SEO_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${SEO_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`,
    'g',
  );
  const cleaned = html.replace(existingRe, '');
  if (!/<\/head>/i.test(cleaned)) {
    throw new Error('Target HTML is missing </head>');
  }
  return cleaned.replace(/<\/head>/i, `${seoBlock}\n</head>`);
}

function unescapeHtmlEntities(str) {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function extractTitleAndDescription(html, dict, isCredits = false) {
  const titleKeyMatch = html.match(/<title\b[^>]*\bdata-i18n="([^"]+)"[^>]*>/i);
  const titleTextMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    (titleKeyMatch && dict[titleKeyMatch[1]]) ||
    (isCredits && typeof dict.pageTitle === 'string' && dict.pageTitle) ||
    (titleTextMatch ? unescapeHtmlEntities(titleTextMatch[1].trim()) : 'VoxFigura');

  const descKeyMatch = html.match(/<meta\b[^>]*name="description"[^>]*data-i18n-attr="[^"]*content:([^";]+)[^"]*"[^>]*>/i);
  const descContentMatch = html.match(/<meta\b[^>]*name="description"[^>]*content="([^"]*)"[^>]*>/i);
  const description =
    (descKeyMatch && dict[descKeyMatch[1]]) ||
    (isCredits && typeof dict.metaDescription === 'string' && dict.metaDescription) ||
    (descContentMatch ? unescapeHtmlEntities(descContentMatch[1].trim()) : '');

  return { title, description };
}

function updateHtmlRootTag(html, { locale, assetBase }) {
  return html.replace(/<html\b[^>]*>/i, (openTag) => {
    let out = updateTagAttribute(openTag, 'lang', locale);
    out = updateTagAttribute(out, 'data-default-lang', locale);
    out = updateTagAttribute(out, 'data-asset-base', assetBase);
    return out;
  });
}

function extractExtraTemplate(html) {
  const m = html.match(/<html\b[^>]*\bdata-i18n-extra="([^"]+)"[^>]*>/i);
  return m ? m[1] : null;
}

function processPage({ targetDir, baseUrl, sourceRelPath, pageSubpath, isCredits, hasCredits }) {
  const srcPath = path.join(targetDir, sourceRelPath);
  if (!fs.existsSync(srcPath)) return [];
  const rawHtml = fs.readFileSync(srcPath, 'utf8');
  const extraTemplate = extractExtraTemplate(rawHtml);
  const generated = [];

  // 1. Inject hreflang + OG into root zh-CN page (preserving zero data-default-lang on root)
  const zhDict = loadLocaleDict(targetDir, 'zh-CN', extraTemplate, isCredits);
  const zhMeta = extractTitleAndDescription(rawHtml, zhDict, isCredits);
  const zhSeo = buildSeoBlock({
    baseUrl,
    pageSubpath,
    locale: 'zh-CN',
    title: zhMeta.title,
    description: zhMeta.description,
  });
  const updatedRootHtml = injectSeoBlock(rawHtml, zhSeo);
  fs.writeFileSync(srcPath, updatedRootHtml, 'utf8');
  generated.push(sourceRelPath);

  // 2. Generate static /en/ and /ja/ pages
  const assetBase = isCredits ? '../../' : '../';
  for (const locale of ['en', 'ja']) {
    const dict = loadLocaleDict(targetDir, locale, extraTemplate, isCredits);
    const meta = LOCALE_META[locale];

    let localized = updateHtmlRootTag(rawHtml, { locale, assetBase });
    if (isCredits) {
      localized = applyCreditsHeadMeta(localized, dict);
    }
    localized = applyDataI18nAttrs(localized, dict);
    localized = applyDataI18nContent(localized, dict);
    localized = updateSwitcherMarkup(localized, locale);
    localized = rewriteRelativePaths(localized, {
      isCredits,
      hasCredits,
      qLang: meta.qLang,
    });

    const pageMeta = extractTitleAndDescription(localized, dict, isCredits);
    const seoBlock = buildSeoBlock({
      baseUrl,
      pageSubpath,
      locale,
      title: pageMeta.title,
      description: pageMeta.description,
    });
    localized = injectSeoBlock(localized, seoBlock);

    if (/<base\b/i.test(localized)) {
      throw new Error(`Unexpected <base> tag found in generated ${locale}/${sourceRelPath}`);
    }

    const destRel = isCredits ? path.join(locale, 'credits', 'index.html') : path.join(locale, 'index.html');
    const destPath = path.join(targetDir, destRel);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, localized, 'utf8');
    generated.push(destRel);
  }

  return generated;
}

function main() {
  const { targetDir, baseUrl } = parseArgs(process.argv);
  const indexPath = path.join(targetDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.error(`[build-website-i18n] Missing ${indexPath}`);
    process.exit(1);
  }
  const hasCredits = fs.existsSync(path.join(targetDir, 'credits', 'index.html'));
  const outputs = [];
  outputs.push(
    ...processPage({
      targetDir,
      baseUrl,
      sourceRelPath: 'index.html',
      pageSubpath: '',
      isCredits: false,
      hasCredits,
    }),
  );
  if (hasCredits) {
    outputs.push(
      ...processPage({
        targetDir,
        baseUrl,
        sourceRelPath: path.join('credits', 'index.html'),
        pageSubpath: 'credits',
        isCredits: true,
        hasCredits,
      }),
    );
  }
  console.log(`[build-website-i18n] Processed ${outputs.length} files in ${targetDir}:`);
  for (const rel of outputs) console.log(`  - ${rel}`);
}

main();

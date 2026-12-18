/* ==========================================================================
 * VoxFigura — Credits, Academic References & Open-Source Acknowledgments
 * Self-contained, XSS-safe (DOM-only), trilingual (zh-CN / en / ja) runtime.
 * ========================================================================== */
(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STORAGE_KEY = 'vc.locale.v1';
  const SUPPORTED = ['zh-CN', 'en', 'ja'];
  const SCRIPT_EL = document.currentScript;

  const state = {
    locale: 'zh-CN',
    catalog: null,
    activeCategory: 'all',
    activeLicense: 'all',
    query: '',
    toastTimer: 0,
  };

  /* ---------------- Locale Resolution Contract ---------------- */
  function normalizeLocale(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
    if (!cleaned) return null;
    if (cleaned === 'zh' || cleaned.startsWith('zh-')) return 'zh-CN';
    if (cleaned === 'ja' || cleaned.startsWith('ja-') || cleaned === 'jp') return 'ja';
    if (cleaned === 'en' || cleaned.startsWith('en-')) return 'en';
    return null;
  }

  function shortLangParam(locale) {
    if (locale === 'en') return 'en';
    if (locale === 'ja') return 'ja';
    return 'zh';
  }

  function readStorageLocale() {
    try {
      return normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  function writeStorageLocale(locale) {
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* ignore storage restrictions */
    }
  }

  function detectInitialLocale() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeLocale(params.get('lang'));
    if (fromQuery) return fromQuery;

    const fromAttr = normalizeLocale(document.documentElement.getAttribute('data-default-lang'));
    if (fromAttr) return fromAttr;

    const fromStorage = readStorageLocale();
    if (fromStorage) return fromStorage;

    const navLangs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const candidate of navLangs) {
      const norm = normalizeLocale(candidate);
      if (norm) return norm;
    }
    return 'zh-CN';
  }

  function getAssetBase() {
    const raw = document.documentElement.getAttribute('data-asset-base') || '../';
    return raw.endsWith('/') ? raw : `${raw}/`;
  }

  function getCatalogUrl() {
    const explicit = document.documentElement.getAttribute('data-credits-catalog');
    if (explicit) return explicit;
    if (SCRIPT_EL && SCRIPT_EL.src) {
      try {
        return new URL('data/credits-catalog.json?v=20261218v113e', SCRIPT_EL.src).href;
      } catch {
        /* fallback below */
      }
    }
    return 'data/credits-catalog.json?v=20261218v113e';
  }

  /* ---------------- Safe DOM & SVG Builders ---------------- */
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'textContent') node.textContent = v;
        else if (k === 'dataset' && typeof v === 'object') {
          for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
        } else {
          node.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  function makeSvgIcon(kind) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('aria-hidden', 'true');

    if (kind === 'copy') {
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', '5.2');
      rect.setAttribute('y', '5.2');
      rect.setAttribute('width', '8.2');
      rect.setAttribute('height', '8.2');
      rect.setAttribute('rx', '1.5');
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M10.8 5.2V3.6A1.4 1.4 0 0 0 9.4 2.2H3.6A1.4 1.4 0 0 0 2.2 3.6v5.8a1.4 1.4 0 0 0 1.4 1.4h1.6');
      svg.append(rect, path);
    } else if (kind === 'bib') {
      const p1 = document.createElementNS(SVG_NS, 'path');
      p1.setAttribute('d', 'M5.5 4.2L2.4 8l3.1 3.8M10.5 4.2L13.6 8l-3.1 3.8M8.8 3.2l-1.6 9.6');
      p1.setAttribute('stroke-linecap', 'round');
      p1.setAttribute('stroke-linejoin', 'round');
      svg.append(p1);
    } else if (kind === 'check') {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', 'M3.2 8.4l3.1 3.1 6.5-6.8');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.append(p);
    } else if (kind === 'ext') {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', 'M4.5 11.5L11.5 4.5M6 4.5h5.5V10');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.append(p);
    }
    return svg;
  }

  /* ---------------- Toast & Clipboard Helpers ---------------- */
  function showToast(message) {
    const toast = document.getElementById('credits-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 2400);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        /* fallback below */
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function downloadBibFile(items, locale) {
    const t = state.catalog.ui[locale];
    const header = [
      '% ==========================================================================',
      `% VoxFigura v${state.catalog.version} — Verified Academic & Open-Source BibTeX Bundle`,
      `% Entries: ${items.length} | Updated: ${state.catalog.updated}`,
      '% Source: https://github.com/Nephelium/VoxFigura',
      '% ==========================================================================',
      '',
    ].join('\n');
    const body = items.map((item) => item.bibtex.trim()).join('\n\n') + '\n';
    const blob = new Blob([header + body], { type: 'application/x-bibtex;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voxfigura-references.bib';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(t.downloadedBib.replace('{count}', String(items.length)));
  }

  /* ---------------- Dynamic Stats Computation ---------------- */
  const CANONICAL_LICENSE_PATTERNS = [
    ['GPL-3.0-or-later', /GPL-3\.0-or-later/i],
    ['GPL-3.0', /\bGPL-3\.0\b(?!-or-later)/i],
    ['GPL-2.0-or-later', /GPL-2\.0-or-later/i],
    ['LGPL-2.1-or-later', /LGPL-2\.1-or-later/i],
    ['MIT-CMU', /MIT-CMU/i],
    ['MIT', /\bMIT\b(?!-CMU)/i],
    ['Apache-2.0', /Apache-2\.0/i],
    ['BSD-2-Clause', /BSD-2-Clause/i],
    ['BSD-3-Clause', /BSD-3-Clause/i],
    ['MPL-2.0', /MPL-2\.0/i],
    ['PSF-2.0', /PSF-2\.0/i],
    ['CC0-1.0', /CC0-1\.0/i],
    ['CC BY 3.0', /CC BY 3\.0/i],
    ['CC BY 4.0', /CC BY 4\.0/i],
    ['CC BY-SA 3.0', /CC BY-SA 3\.0/i],
    ['CC BY-SA 4.0', /CC BY-SA 4\.0/i],
    ['CC BY-NC 4.0', /CC BY-NC 4\.0/i],
    ['CC BY-NC-SA 4.0', /CC BY-NC-SA 4\.0/i],
    ['CC BY-NC-ND 4.0', /CC BY-NC-ND 4\.0/i],
    ['SIL OFL 1.1', /SIL OFL 1\.1/i],
    ['Unicode License V3', /Unicode License V3/i],
    ['STK Permissive', /STK Permissive/i],
    ['Academic / Research Terms', /Academic|Research|LDC|OpenSLR/i],
  ];

  function computeStats(items) {
    const refs = items.filter((it) => it.category === 'references').length;
    const oss = items.length - refs;
    const matchedLicenses = new Set();
    for (const item of items) {
      const lic = item.license || '';
      for (const [label, re] of CANONICAL_LICENSE_PATTERNS) {
        if (re.test(lic)) matchedLicenses.add(label);
      }
    }
    return {
      refs,
      oss,
      licenses: matchedLicenses.size,
      total: items.length,
    };
  }

  function renderStats() {
    if (!state.catalog) return;
    const stats = computeStats(state.catalog.items);
    const setVal = (id, val) => {
      const node = document.getElementById(id);
      if (node) node.textContent = String(val);
    };
    setVal('stat-refs', stats.refs);
    setVal('stat-oss', stats.oss);
    setVal('stat-licenses', stats.licenses);
    setVal('stat-total', stats.total);
  }

  /* ---------------- Filtering & Search ---------------- */
  function itemMatchesQuery(item, q) {
    if (!q) return true;
    const sub = state.catalog.subgroups[item.subgroup] || {};
    const haystack = [
      item.id,
      item.year,
      item.license,
      item.bibtexKey,
      item.citation,
      item.title['zh-CN'],
      item.title.en,
      item.title.ja,
      item.authors['zh-CN'],
      item.authors.en,
      item.authors.ja,
      item.role['zh-CN'],
      item.role.en,
      item.role.ja,
      sub['zh-CN'] || '',
      sub.en || '',
      sub.ja || '',
    ].join(' ').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((tok) => haystack.includes(tok));
  }

  function itemMatchesLicense(item, licGroup) {
    if (licGroup === 'all') return true;
    return Array.isArray(item.licenseGroups) && item.licenseGroups.includes(licGroup);
  }

  function getFilteredItems(overrideCategory) {
    if (!state.catalog) return [];
    const cat = overrideCategory !== undefined ? overrideCategory : state.activeCategory;
    const q = state.query.trim().toLowerCase();
    return state.catalog.items.filter((item) => {
      if (cat !== 'all' && item.category !== cat) return false;
      if (!itemMatchesLicense(item, state.activeLicense)) return false;
      return itemMatchesQuery(item, q);
    });
  }

  /* ---------------- License Badge Visual Tone ---------------- */
  function getLicenseTone(item) {
    const groups = item.licenseGroups || [];
    if (groups.includes('gpl')) return 'tone-gpl';
    if (groups.includes('ofl')) return 'tone-ofl';
    if (groups.includes('cc-by') || groups.includes('cc-sa')) return 'tone-cc';
    if (groups.includes('mit')) return 'tone-mit';
    if (groups.includes('apache')) return 'tone-apache';
    if (groups.includes('bsd')) return 'tone-bsd';
    return 'tone-academic';
  }

  /* ---------------- Renderers ---------------- */
  function applyStaticUiCopy() {
    if (!state.catalog) return;
    const loc = state.locale;
    const t = state.catalog.ui[loc];
    if (!t) return;

    document.documentElement.lang = loc;
    document.title = t.pageTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', t.metaDescription);

    document.querySelectorAll('[data-credits-i18n]').forEach((node) => {
      const key = node.getAttribute('data-credits-i18n');
      if (key && typeof t[key] === 'string') {
        node.textContent = t[key];
      }
    });

    document.querySelectorAll('[data-credits-i18n-attr]').forEach((node) => {
      const spec = node.getAttribute('data-credits-i18n-attr') || '';
      for (const pair of spec.split(';')) {
        const idx = pair.indexOf(':');
        if (idx <= 0) continue;
        const attr = pair.slice(0, idx).trim();
        const key = pair.slice(idx + 1).trim();
        if (attr && key && typeof t[key] === 'string') {
          node.setAttribute(attr, t[key]);
        }
      }
    });

    // Update outbound home & app links preserving current language & assetBase
    const base = getAssetBase();
    const short = shortLangParam(loc);
    document.querySelectorAll('[data-home-link]').forEach((a) => {
      a.setAttribute('href', `${base}?lang=${short}`);
    });
    document.querySelectorAll('[data-app-link]').forEach((a) => {
      a.setAttribute('href', `${base}app/?lang=${short}`);
    });

    // Update language dropdown checked state
    document.querySelectorAll('[data-lang-choice]').forEach((btn) => {
      const choice = btn.getAttribute('data-lang-choice');
      btn.setAttribute('aria-checked', choice === loc ? 'true' : 'false');
    });
  }

  function renderTribute() {
    if (!state.catalog) return;
    const tr = state.catalog.tribute[state.locale];
    if (!tr) return;

    const setText = (id, text) => {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    };

    setText('tribute-eyebrow', tr.eyebrow);
    setText('tribute-quote', tr.pullQuote);
    setText('tribute-signature', tr.signature);
    setText('tribute-signature-meta', tr.signatureMeta);
    setText('tribute-compliance-title', tr.complianceTitle);

    const listEl = document.getElementById('tribute-compliance-list');
    if (listEl) {
      listEl.replaceChildren(...tr.complianceItems.map((line) => el('li', { textContent: line })));
    }

    const bodyEl = document.getElementById('tribute-body');
    if (bodyEl) {
      const nodes = tr.paragraphs.map((para) => el('p', { textContent: para }));
      if (typeof tr.closingWish === 'string' && tr.closingWish.trim()) {
        nodes.push(el('p', { className: 'tribute-closing-wish' }, el('strong', { textContent: tr.closingWish })));
      }
      bodyEl.replaceChildren(...nodes);
    }
  }

  function renderCategoryTabs() {
    const wrap = document.getElementById('category-tabs');
    if (!wrap || !state.catalog) return;
    const loc = state.locale;
    const t = state.catalog.ui[loc];

    const allCount = getFilteredItems('all').length;
    const buttons = [];

    buttons.push(
      el(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': state.activeCategory === 'all' ? 'true' : 'false',
          dataset: { catTab: 'all' },
        },
        el('span', { textContent: t.tabAll }),
        el('span', { className: 'tab-count', textContent: String(allCount) }),
      ),
    );

    for (const cat of state.catalog.categories) {
      const count = getFilteredItems(cat.id).length;
      buttons.push(
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': state.activeCategory === cat.id ? 'true' : 'false',
            dataset: { catTab: cat.id },
          },
          el('span', { textContent: cat.navLabel[loc] }),
          el('span', { className: 'tab-count', textContent: String(count) }),
        ),
      );
    }

    wrap.replaceChildren(...buttons);
  }

  function renderLicenseChips() {
    const wrap = document.getElementById('license-chips');
    if (!wrap || !state.catalog) return;
    const loc = state.locale;

    const chips = state.catalog.licenseGroups.map((lg) =>
      el('button', {
        type: 'button',
        className: 'lic-chip',
        'aria-pressed': state.activeLicense === lg.id ? 'true' : 'false',
        dataset: { licFilter: lg.id },
        textContent: lg.label[loc],
      }),
    );

    wrap.replaceChildren(...chips);
  }

  function buildCard(item) {
    const loc = state.locale;
    const t = state.catalog.ui[loc];
    const subLabel = (state.catalog.subgroups[item.subgroup] && state.catalog.subgroups[item.subgroup][loc]) || '';

    const copyCitBtn = el(
      'button',
      {
        type: 'button',
        className: 'card-action-btn',
        dataset: { copyKind: 'citation', itemId: item.id },
      },
      makeSvgIcon('copy'),
      el('span', { textContent: t.copyCitation }),
    );

    const copyBibBtn = el(
      'button',
      {
        type: 'button',
        className: 'card-action-btn',
        dataset: { copyKind: 'bibtex', itemId: item.id },
      },
      makeSvgIcon('bib'),
      el('span', { textContent: t.copyBibtex }),
    );

    const linkNodes = (item.links || []).map((lnk) => {
      const lbl = (t.linkLabels && t.linkLabels[lnk.kind]) || lnk.kind;
      return el(
        'a',
        {
          className: 'card-ext-link',
          href: lnk.url,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        el('span', { textContent: lbl }),
        makeSvgIcon('ext'),
      );
    });

    return el(
      'article',
      {
        className: 'credit-card',
        dataset: { cat: item.category, id: item.id },
      },
      el(
        'div',
        { className: 'card-meta-top' },
        el(
          'div',
          { className: 'card-tags-left' },
          el('span', { className: 'card-id mono', textContent: item.id }),
          subLabel ? el('span', { className: 'card-subgroup', textContent: subLabel }) : null,
          item.year ? el('span', { className: 'card-year mono', textContent: item.year }) : null,
        ),
        el('span', {
          className: `lic-badge ${getLicenseTone(item)}`,
          textContent: item.license,
        }),
      ),
      el('h4', { className: 'card-title', textContent: item.title[loc] }),
      el('p', { className: 'card-authors', textContent: item.authors[loc] }),
      el('p', { className: 'card-role', textContent: item.role[loc] }),
      item.citation
        ? el('div', {
            className: 'card-citation-box',
            'aria-label': t.citationLabel,
            textContent: item.citation,
          })
        : null,
      el(
        'div',
        { className: 'card-footer' },
        el('div', { className: 'card-copy-actions' }, copyCitBtn, copyBibBtn),
        linkNodes.length ? el('div', { className: 'card-links' }, ...linkNodes) : null,
      ),
    );
  }

  function renderCatalog() {
    if (!state.catalog) return;
    const loc = state.locale;
    const t = state.catalog.ui[loc];
    const sectionsEl = document.getElementById('catalog-sections');
    const emptyEl = document.getElementById('catalog-empty');
    const countEl = document.getElementById('result-count');
    const resetBtn = document.getElementById('reset-filters');
    const clearSearchBtn = document.getElementById('clear-search');

    if (clearSearchBtn) clearSearchBtn.hidden = !state.query.trim();

    renderCategoryTabs();
    renderLicenseChips();

    const filtered = getFilteredItems();
    const total = state.catalog.items.length;

    if (countEl) {
      countEl.textContent = t.resultCountTpl
        .replace('{shown}', String(filtered.length))
        .replace('{total}', String(total));
    }

    const isFiltered = state.activeCategory !== 'all' || state.activeLicense !== 'all' || Boolean(state.query.trim());
    if (resetBtn) resetBtn.hidden = !isFiltered;

    if (!filtered.length) {
      if (sectionsEl) sectionsEl.replaceChildren();
      if (emptyEl) emptyEl.hidden = false;
      return;
    }

    if (emptyEl) emptyEl.hidden = true;

    const visibleCats = state.activeCategory === 'all'
      ? state.catalog.categories
      : state.catalog.categories.filter((c) => c.id === state.activeCategory);

    const frag = document.createDocumentFragment();
    for (const cat of visibleCats) {
      const catItems = filtered.filter((it) => it.category === cat.id);
      if (!catItems.length) continue;

      const secHead = el(
        'div',
        { className: 'cat-section-head' },
        el(
          'div',
          null,
          el('span', { className: 'cat-section-kicker', textContent: `${cat.num} · ${cat.id.toUpperCase()}` }),
          el('h3', { className: 'cat-section-title', textContent: cat.title[loc] }),
          el('p', { className: 'cat-section-sub', textContent: cat.subtitle[loc] }),
        ),
        el('span', { className: 'cat-section-count', textContent: String(catItems.length) }),
      );

      const grid = el('div', { className: 'credits-grid' }, ...catItems.map((it) => buildCard(it)));
      frag.appendChild(el('section', { className: 'cat-section', id: cat.id }, secHead, grid));
    }

    if (sectionsEl) sectionsEl.replaceChildren(frag);
  }

  function setLocale(nextLocale, { updateHistory = true } = {}) {
    const norm = normalizeLocale(nextLocale) || 'zh-CN';
    state.locale = norm;
    writeStorageLocale(norm);

    if (updateHistory) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('lang', shortLangParam(norm));
        window.history.replaceState(null, '', url.toString());
      } catch {
        /* ignore file:// history restrictions */
      }
    }

    applyStaticUiCopy();
    renderTribute();
    renderCatalog();
  }

  /* ---------------- Language Switcher Keyboard & Pointer UX ---------------- */
  function initLangSwitcher() {
    const btn = document.getElementById('lang-btn');
    const menu = document.getElementById('lang-menu');
    const switcher = document.getElementById('lang-switcher');
    if (!btn || !menu || !switcher) return;

    const getOptions = () => Array.from(menu.querySelectorAll('[data-lang-choice]'));

    function openMenu(focusFirst = false) {
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      if (focusFirst) {
        const active = menu.querySelector('[aria-checked="true"]') || getOptions()[0];
        if (active) active.focus();
      }
    }

    function closeMenu(returnFocus = false) {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (returnFocus) btn.focus();
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (menu.hidden) openMenu(false);
      else closeMenu(false);
    });

    btn.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        openMenu(true);
      } else if (ev.key === 'Escape') {
        closeMenu(true);
      }
    });

    menu.addEventListener('click', (ev) => {
      const opt = ev.target.closest('[data-lang-choice]');
      if (!opt) return;
      const choice = opt.getAttribute('data-lang-choice');
      if (choice && SUPPORTED.includes(choice)) {
        setLocale(choice, { updateHistory: true });
      }
      closeMenu(true);
    });

    menu.addEventListener('keydown', (ev) => {
      const opts = getOptions();
      const idx = opts.indexOf(document.activeElement);
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMenu(true);
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        opts[(idx + 1 + opts.length) % opts.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        opts[(idx - 1 + opts.length) % opts.length].focus();
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        opts[0].focus();
      } else if (ev.key === 'End') {
        ev.preventDefault();
        opts[opts.length - 1].focus();
      } else if (ev.key === 'Tab') {
        closeMenu(false);
      }
    });

    document.addEventListener('click', (ev) => {
      if (!menu.hidden && !switcher.contains(ev.target)) {
        closeMenu(false);
      }
    });
  }

  let refreshScrollEffects = () => {};

  /* ---------------- Adaptive Scroll Header & Progress Bar ---------------- */
  function initScrollEffects() {
    const header = document.getElementById('site-header');
    const prog = document.getElementById('read-progress');
    const hero = document.getElementById('top');
    const colophon = document.getElementById('colophon');
    if (!header) return;

    let raf = 0;
    function update() {
      raf = 0;
      const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.max(0, Math.min(100, (window.scrollY / docH) * 100));
      if (prog) prog.style.width = `${pct.toFixed(2)}%`;

      const probeY = 64;
      let tone = 'light';
      if (hero && hero.getBoundingClientRect().bottom > probeY) {
        tone = 'vermilion';
      } else if (colophon && colophon.getBoundingClientRect().top <= probeY) {
        tone = 'dark';
      }
      if (header.getAttribute('data-tone') !== tone) {
        header.setAttribute('data-tone', tone);
      }
    }

    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };

    refreshScrollEffects = update;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    update();
  }

  function getCatalogAnchorY() {
    const anchor = document.getElementById('catalog-console-anchor');
    if (!anchor) return null;
    const stickyTopOffset = 68;
    return Math.max(0, Math.round(anchor.getBoundingClientRect().top + window.scrollY - stickyTopOffset));
  }

  /* Prevent viewport from collapsing into #colophon when filtering shrinks the list */
  function applyCatalogFilter(mutate, focusSelector) {
    const anchorY = getCatalogAnchorY();
    const wasBelowConsole = anchorY !== null && window.scrollY > anchorY + 2;
    mutate();
    renderCatalog();
    const nextAnchorY = getCatalogAnchorY();
    const targetY = nextAnchorY !== null ? nextAnchorY : anchorY;
    if (targetY !== null && (wasBelowConsole || window.scrollY > targetY + 2)) {
      const rootEl = document.documentElement;
      const prevBehavior = rootEl.style.scrollBehavior;
      rootEl.style.scrollBehavior = 'auto';
      window.scrollTo(0, targetY);
      rootEl.style.scrollBehavior = prevBehavior;
    }
    if (focusSelector) {
      const nextFocus = document.querySelector(focusSelector);
      if (nextFocus && typeof nextFocus.focus === 'function') {
        nextFocus.focus({ preventScroll: true });
      }
    }
    refreshScrollEffects();
  }

  /* ---------------- Interactive Controls Wiring ---------------- */
  function initInteractions() {
    const tabsEl = document.getElementById('category-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-cat-tab]');
        if (!btn) return;
        const cat = btn.getAttribute('data-cat-tab') || 'all';
        applyCatalogFilter(
          () => {
            state.activeCategory = cat;
          },
          `[data-cat-tab="${cat}"]`,
        );
      });
    }

    const licEl = document.getElementById('license-chips');
    if (licEl) {
      licEl.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-lic-filter]');
        if (!btn) return;
        const lic = btn.getAttribute('data-lic-filter') || 'all';
        applyCatalogFilter(
          () => {
            state.activeLicense = lic;
          },
          `[data-lic-filter="${lic}"]`,
        );
      });
    }

    const searchInput = document.getElementById('catalog-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        applyCatalogFilter(() => {
          state.query = searchInput.value;
        });
      });
    }

    const clearSearchBtn = document.getElementById('clear-search');
    if (clearSearchBtn && searchInput) {
      clearSearchBtn.addEventListener('click', () => {
        applyCatalogFilter(() => {
          state.query = '';
          searchInput.value = '';
        });
        searchInput.focus({ preventScroll: true });
      });
    }

    const resetFilters = () => {
      applyCatalogFilter(() => {
        state.activeCategory = 'all';
        state.activeLicense = 'all';
        state.query = '';
        if (searchInput) searchInput.value = '';
      });
    };

    const resetBtn = document.getElementById('reset-filters');
    const emptyResetBtn = document.getElementById('empty-reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', resetFilters);
    if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetFilters);

    // Navbar category jump links ensure the target section is visible before scrolling
    document.querySelectorAll('[data-cat-jump]').forEach((link) => {
      link.addEventListener('click', (ev) => {
        const targetCat = link.getAttribute('data-cat-jump');
        if (!targetCat) return;
        const existingSec = document.getElementById(targetCat);
        if (!existingSec || (state.activeCategory !== 'all' && state.activeCategory !== targetCat)) {
          ev.preventDefault();
          state.activeCategory = 'all';
          state.activeLicense = 'all';
          state.query = '';
          if (searchInput) searchInput.value = '';
          renderCatalog();
          refreshScrollEffects();
          const sec = document.getElementById(targetCat);
          if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });

    // Card Copy Citation & Copy BibTeX delegation
    const sectionsEl = document.getElementById('catalog-sections');
    if (sectionsEl) {
      sectionsEl.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-copy-kind]');
        if (!btn || !state.catalog) return;
        const kind = btn.getAttribute('data-copy-kind');
        const id = btn.getAttribute('data-item-id');
        const item = state.catalog.items.find((it) => it.id === id);
        if (!item) return;

        const t = state.catalog.ui[state.locale];
        const payload = kind === 'bibtex' ? item.bibtex : item.citation;
        const ok = await copyText(payload);

        if (ok) {
          showToast(kind === 'bibtex' ? t.copiedBibtex : t.copiedCitation);
          btn.classList.add('is-copied');
          window.setTimeout(() => btn.classList.remove('is-copied'), 1200);
        } else {
          showToast(t.copyFailed);
        }
      });
    }

    // Batch copy & download BibTeX
    const copyFilteredBtn = document.getElementById('copy-filtered-bib');
    if (copyFilteredBtn) {
      copyFilteredBtn.addEventListener('click', async () => {
        if (!state.catalog) return;
        const t = state.catalog.ui[state.locale];
        const list = getFilteredItems();
        if (!list.length) return;
        const text = list.map((it) => it.bibtex.trim()).join('\n\n') + '\n';
        const ok = await copyText(text);
        showToast(ok ? t.copiedAllBib.replace('{count}', String(list.length)) : t.copyFailed);
      });
    }

    const handleDownloadAll = () => {
      if (!state.catalog) return;
      downloadBibFile(state.catalog.items, state.locale);
    };
    const dlBtn = document.getElementById('download-all-bib');
    const heroDlBtn = document.getElementById('hero-download-bib');
    if (dlBtn) dlBtn.addEventListener('click', handleDownloadAll);
    if (heroDlBtn) heroDlBtn.addEventListener('click', handleDownloadAll);
  }

  /* ---------------- Bootstrap ---------------- */
  async function boot() {
    state.locale = detectInitialLocale();
    initLangSwitcher();
    initScrollEffects();
    initInteractions();

    try {
      const resp = await fetch(getCatalogUrl(), { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.catalog = await resp.json();
      renderStats();
      setLocale(state.locale, { updateHistory: false });
    } catch (err) {
      const countEl = document.getElementById('result-count');
      if (countEl) countEl.textContent = `Catalog load error: ${err?.message || err}`;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    void boot();
  }
})();

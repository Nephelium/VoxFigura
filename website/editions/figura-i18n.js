/* ==========================================================================
 * VoxFigura Website Trilingual Runtime (zh-CN / en / ja)
 * Shared locale contract:
 *   Canonical codes: 'zh-CN' | 'en' | 'ja'
 *   Storage key    : localStorage['vc.locale.v1']
 *   Priority       : URL ?lang= > <html data-default-lang> > localStorage > navigator.languages
 *   Asset base     : <html data-asset-base="../"> (no <base> tag)
 * ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'vc.locale.v1';
  const LOCALE_VER = '20261224v1110';
  const SUPPORTED = ['zh-CN', 'en', 'ja'];
  const ENDONYMS = {
    'zh-CN': '简体中文',
    en: 'English',
    ja: '日本語',
  };
  const SHORT_LABELS = {
    'zh-CN': '中文',
    en: 'EN',
    ja: 'JA',
  };

  function normalizeLocale(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const s = raw.trim().toLowerCase().replace(/_/g, '-');
    if (!s) return null;
    if (s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'zh-sg' || s.startsWith('zh-')) {
      return 'zh-CN';
    }
    if (s === 'ja' || s === 'jp' || s.startsWith('ja-')) {
      return 'ja';
    }
    if (s === 'en' || s.startsWith('en-')) {
      return 'en';
    }
    return null;
  }

  function toQueryParam(locale) {
    const norm = normalizeLocale(locale) || 'zh-CN';
    if (norm === 'zh-CN') return 'zh';
    return norm;
  }

  function safeGetStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeSetStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* ignore private browsing / quota errors */
    }
  }

  function detectNavigatorLocale() {
    const list = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : (navigator.language ? [navigator.language] : []);
    for (const entry of list) {
      const low = String(entry || '').trim().toLowerCase();
      if (!low) continue;
      if (low.startsWith('ja')) return 'ja';
      if (low.startsWith('zh')) return 'zh-CN';
      if (low.startsWith('en')) return 'en';
    }
    return 'en';
  }

  function resolveInitialLocale() {
    try {
      const sp = new URLSearchParams(window.location.search);
      const fromUrl = normalizeLocale(sp.get('lang'));
      if (fromUrl) return fromUrl;
    } catch {
      /* ignore URL parsing edge cases */
    }

    const htmlDefault = normalizeLocale(document.documentElement.getAttribute('data-default-lang'));
    if (htmlDefault) return htmlDefault;

    const stored = normalizeLocale(safeGetStorage(STORAGE_KEY));
    if (stored) return stored;

    return detectNavigatorLocale();
  }

  function getAssetBase() {
    return document.documentElement.getAttribute('data-asset-base') || '';
  }

  function resolveAsset(relPath) {
    if (!relPath || typeof relPath !== 'string') return relPath;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(relPath)) return relPath;
    const base = getAssetBase();
    const cleaned = relPath.replace(/^\.\//, '');
    return base ? (base + cleaned) : cleaned;
  }

  function formatParams(str, params) {
    if (!params || typeof str !== 'string') return str;
    return str.replace(/\{(\w+)\}/g, (match, key) => {
      return Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined
        ? String(params[key])
        : match;
    });
  }

  const dictCache = new Map();
  let currentLocale = resolveInitialLocale();
  let currentDict = {};
  let fallbackDict = {};

  async function fetchLocaleDict(locale) {
    if (dictCache.has(locale)) return dictCache.get(locale);
    const url = resolveAsset('editions/locales/' + locale + '.json') + '?v=' + LOCALE_VER;
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Failed to load locale ' + locale + ': HTTP ' + res.status);
    let data = await res.json();

    const extraTemplate = document.documentElement.getAttribute('data-i18n-extra');
    if (extraTemplate) {
      const extraPath = resolveAsset(extraTemplate.replace('{lang}', locale)) + '?v=' + LOCALE_VER;
      try {
        const extraRes = await fetch(extraPath, { credentials: 'same-origin' });
        if (extraRes.ok) {
          const extraData = await extraRes.json();
          data = Object.assign({}, data, extraData);
        }
      } catch {
        /* ignore optional extra locale file failure */
      }
    }

    dictCache.set(locale, data);
    return data;
  }

  function has(key) {
    return Object.prototype.hasOwnProperty.call(currentDict, key) ||
      Object.prototype.hasOwnProperty.call(fallbackDict, key);
  }

  function t(key, params, fallback) {
    let raw;
    if (Object.prototype.hasOwnProperty.call(currentDict, key)) {
      raw = currentDict[key];
    } else if (Object.prototype.hasOwnProperty.call(fallbackDict, key)) {
      raw = fallbackDict[key];
    } else {
      raw = fallback !== undefined ? fallback : key;
    }
    return formatParams(raw, params);
  }

  function isDecoratedOutboundHref(href) {
    if (!href) return false;
    const clean = href.trim();
    if (!clean || clean.startsWith('#') || clean.startsWith('mailto:') || clean.startsWith('javascript:')) {
      return false;
    }
    if (/^https?:\/\/www\.phonetictoolbox\.com\/voxfigura\/lisao(?:\/|$|[?#])/i.test(clean)) {
      return true;
    }
    if (/^(?:(?:\.\.\/)+|\.\/|\/voxfigura\/)?(?:app|credits|lisao)\/(?:$|[?#])/i.test(clean)) {
      return true;
    }
    return false;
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
    return base + (qs ? '?' + qs : '') + hash;
  }

  function decorateOutboundLinks(root, locale) {
    const scope = root || document;
    const qLang = toQueryParam(locale || currentLocale);
    scope.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (a.hasAttribute('data-i18n-lang-link') || isDecoratedOutboundHref(href)) {
        a.setAttribute('href', setHrefLangParam(href, qLang));
      }
    });
  }

  function updateSwitcherUI(root, locale) {
    const scope = root || document;
    const loc = locale || currentLocale;
    scope.querySelectorAll('[data-lang-switcher]').forEach((sw) => {
      const fullEl = sw.querySelector('.lang-label-full');
      const shortEl = sw.querySelector('.lang-label-short');
      if (fullEl) fullEl.textContent = ENDONYMS[loc] || loc;
      if (shortEl) shortEl.textContent = SHORT_LABELS[loc] || loc;
      sw.querySelectorAll('[data-lang-option]').forEach((opt) => {
        const optLang = normalizeLocale(opt.getAttribute('data-lang-option'));
        const active = optLang === loc;
        opt.setAttribute('aria-checked', active ? 'true' : 'false');
        opt.classList.toggle('is-active', active);
      });
    });
  }

  function applyDom(root) {
    const scope = root || document;
    document.documentElement.lang = currentLocale;
    document.documentElement.dataset.locale = currentLocale;

    if (scope === document) {
      const titleEl = document.querySelector('title[data-i18n]');
      if (titleEl) {
        const key = titleEl.getAttribute('data-i18n');
        if (key && has(key)) document.title = t(key);
      }
      const descMeta = document.querySelector('meta[name="description"][data-i18n-attr]');
      if (descMeta) {
        const spec = descMeta.getAttribute('data-i18n-attr') || '';
        spec.split(';').forEach((pair) => {
          const idx = pair.indexOf(':');
          if (idx <= 0) return;
          const attr = pair.slice(0, idx).trim();
          const key = pair.slice(idx + 1).trim();
          if (attr && key && has(key)) descMeta.setAttribute(attr, t(key));
        });
      }
    }

    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      if (el.tagName === 'TITLE') return;
      const key = el.getAttribute('data-i18n');
      if (key && has(key)) el.textContent = t(key);
    });

    scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      if (key && has(key)) el.innerHTML = t(key);
    });

    scope.querySelectorAll('[data-i18n-attr]').forEach((el) => {
      const spec = el.getAttribute('data-i18n-attr') || '';
      spec.split(';').forEach((pair) => {
        const idx = pair.indexOf(':');
        if (idx <= 0) return;
        const attr = pair.slice(0, idx).trim();
        const key = pair.slice(idx + 1).trim();
        if (attr && key && has(key)) el.setAttribute(attr, t(key));
      });
    });

    updateSwitcherUI(scope, currentLocale);
    decorateOutboundLinks(scope, currentLocale);
  }

  let switchersBound = false;

  function bindLanguageSwitchers(root) {
    const scope = root || document;
    const switchers = Array.from(scope.querySelectorAll('[data-lang-switcher]'));
    if (!switchers.length) return;

    function closeAll(except) {
      document.querySelectorAll('[data-lang-switcher]').forEach((sw) => {
        if (sw === except) return;
        const trigger = sw.querySelector('[data-lang-trigger]');
        const menu = sw.querySelector('[data-lang-menu]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
        if (menu) menu.hidden = true;
        sw.classList.remove('is-open');
      });
    }

    switchers.forEach((sw) => {
      if (sw.dataset.langBound === '1') return;
      sw.dataset.langBound = '1';

      const trigger = sw.querySelector('[data-lang-trigger]');
      const menu = sw.querySelector('[data-lang-menu]');
      const options = Array.from(sw.querySelectorAll('[data-lang-option]'));
      if (!trigger || !menu || !options.length) return;

      function openMenu(focusTarget) {
        closeAll(sw);
        menu.hidden = false;
        sw.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        if (focusTarget === 'first') {
          options[0].focus();
        } else if (focusTarget === 'last') {
          options[options.length - 1].focus();
        } else if (focusTarget === 'active') {
          const active = options.find((o) => o.getAttribute('aria-checked') === 'true') || options[0];
          active.focus();
        }
      }

      function closeMenu(restoreFocus) {
        menu.hidden = true;
        sw.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus) trigger.focus();
      }

      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.hidden) openMenu(null);
        else closeMenu(false);
      });

      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openMenu('active');
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          openMenu('last');
        } else if (e.key === 'Escape') {
          if (!menu.hidden) {
            e.preventDefault();
            closeMenu(true);
          }
        }
      });

      menu.addEventListener('keydown', (e) => {
        const idx = options.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          options[(idx + 1 + options.length) % options.length].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          options[(idx - 1 + options.length) % options.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          options[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          options[options.length - 1].focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu(true);
        } else if (e.key === 'Tab') {
          closeMenu(false);
        }
      });

      options.forEach((opt) => {
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          const chosen = opt.getAttribute('data-lang-option');
          closeMenu(true);
          if (chosen) {
            setLocale(chosen, { updateUrl: true });
          }
        });
      });
    });

    if (!switchersBound) {
      switchersBound = true;
      document.addEventListener('click', (e) => {
        const target = e.target;
        if (target && target.closest && target.closest('[data-lang-switcher]')) return;
        closeAll(null);
      });
    }
  }

  let navDropdownsBound = false;

  function bindNavDropdowns(root) {
    const scope = root || document;
    const dropdowns = Array.from(scope.querySelectorAll('[data-nav-dropdown]'));
    if (!dropdowns.length) return;

    function closeAll(except) {
      document.querySelectorAll('[data-nav-dropdown]').forEach((dd) => {
        if (dd === except) return;
        const trigger = dd.querySelector('[data-nav-dropdown-trigger]');
        const menu = dd.querySelector('[data-nav-dropdown-menu]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
        if (menu) menu.hidden = true;
        dd.classList.remove('is-open');
      });
    }

    dropdowns.forEach((dd) => {
      if (dd.dataset.navDropdownBound === '1') return;
      dd.dataset.navDropdownBound = '1';

      const trigger = dd.querySelector('[data-nav-dropdown-trigger]');
      const menu = dd.querySelector('[data-nav-dropdown-menu]');
      const items = Array.from(dd.querySelectorAll('[role="menuitem"]'));
      if (!trigger || !menu || !items.length) return;

      let closeTimer = null;
      let openedByHoverAt = 0;

      function cancelClose() {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      }

      function openMenu(focusTarget, fromHover) {
        cancelClose();
        closeAll(dd);
        // Close language menu if open so menus never overlap
        document.querySelectorAll('[data-lang-switcher]').forEach((sw) => {
          const lt = sw.querySelector('[data-lang-trigger]');
          const lm = sw.querySelector('[data-lang-menu]');
          if (lt) lt.setAttribute('aria-expanded', 'false');
          if (lm) lm.hidden = true;
          sw.classList.remove('is-open');
        });
        const wasHidden = menu.hidden;
        menu.hidden = false;
        dd.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        if (fromHover && wasHidden) {
          openedByHoverAt = Date.now();
        } else if (!fromHover) {
          openedByHoverAt = 0;
        }
        if (focusTarget === 'first') items[0].focus();
        else if (focusTarget === 'last') items[items.length - 1].focus();
      }

      function closeMenu(restoreFocus) {
        cancelClose();
        openedByHoverAt = 0;
        menu.hidden = true;
        dd.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus) trigger.focus();
      }

      dd.addEventListener('mouseenter', () => {
        if (window.matchMedia && window.matchMedia('(hover: hover)').matches) {
          openMenu(null, true);
        }
      });

      dd.addEventListener('mouseleave', () => {
        if (window.matchMedia && window.matchMedia('(hover: hover)').matches) {
          cancelClose();
          closeTimer = setTimeout(() => closeMenu(false), 160);
        }
      });

      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.hidden) {
          openMenu(null, false);
        } else if (openedByHoverAt && (Date.now() - openedByHoverAt) < 600) {
          // Hover just opened the menu right before click: keep it open cleanly!
          openedByHoverAt = 0;
        } else {
          closeMenu(false);
        }
      });

      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openMenu('first');
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          openMenu('last');
        } else if (e.key === 'Escape' && !menu.hidden) {
          e.preventDefault();
          closeMenu(true);
        }
      });

      menu.addEventListener('keydown', (e) => {
        const idx = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          items[(idx + 1 + items.length) % items.length].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          items[(idx - 1 + items.length) % items.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          items[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          items[items.length - 1].focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu(true);
        } else if (e.key === 'Tab') {
          closeMenu(false);
        }
      });
    });

    if (!navDropdownsBound) {
      navDropdownsBound = true;
      document.addEventListener('click', (e) => {
        const target = e.target;
        if (target && target.closest && target.closest('[data-nav-dropdown]')) return;
        closeAll(null);
      });
    }
  }

  async function setLocale(nextLocale, opts) {
    const norm = normalizeLocale(nextLocale);
    if (!norm) return currentLocale;
    const options = opts || {};
    const prevLocale = currentLocale;

    safeSetStorage(STORAGE_KEY, norm);

    if (options.updateUrl !== false) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('lang', toQueryParam(norm));
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch {
        /* ignore history.replaceState errors on file:// */
      }
    }

    currentLocale = norm;
    document.documentElement.lang = currentLocale;
    document.documentElement.dataset.locale = currentLocale;

    try {
      currentDict = await fetchLocaleDict(currentLocale);
    } catch (err) {
      console.warn('[VoxFiguraI18n] Failed to switch locale:', err);
    }

    applyDom(document);

    const detail = { locale: currentLocale, prevLocale, dict: currentDict };
    window.dispatchEvent(new CustomEvent('voxfigura:lang-change', { detail }));
    document.dispatchEvent(new CustomEvent('voxfigura:lang-change', { detail }));
    return currentLocale;
  }

  // Apply lang attribute immediately to prevent typography flash before JSON resolves
  document.documentElement.lang = currentLocale;
  document.documentElement.dataset.locale = currentLocale;

  const ready = (async function init() {
    if (document.readyState === 'loading') {
      await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    }

    bindLanguageSwitchers(document);
    bindNavDropdowns(document);
    updateSwitcherUI(document, currentLocale);
    decorateOutboundLinks(document, currentLocale);

    // If URL explicitly specified ?lang=, persist it so outbound & subsequent visits match
    try {
      const sp = new URLSearchParams(window.location.search);
      if (normalizeLocale(sp.get('lang'))) {
        safeSetStorage(STORAGE_KEY, currentLocale);
      }
    } catch {
      /* ignore */
    }

    try {
      if (currentLocale !== 'zh-CN') {
        const [active, zh] = await Promise.all([
          fetchLocaleDict(currentLocale),
          fetchLocaleDict('zh-CN').catch(() => ({})),
        ]);
        currentDict = active;
        fallbackDict = zh;
      } else {
        currentDict = await fetchLocaleDict('zh-CN');
        fallbackDict = currentDict;
      }
      applyDom(document);
    } catch (err) {
      console.warn('[VoxFiguraI18n] Locale load failed, keeping static markup:', err);
    }

    const detail = { locale: currentLocale, prevLocale: null, dict: currentDict };
    window.dispatchEvent(new CustomEvent('voxfigura:lang-change', { detail }));
    document.dispatchEvent(new CustomEvent('voxfigura:lang-change', { detail }));
    return currentLocale;
  })();

  window.VoxFiguraI18n = {
    STORAGE_KEY,
    SUPPORTED,
    ENDONYMS,
    SHORT_LABELS,
    ready,
    getLocale: () => currentLocale,
    setLocale,
    normalizeLocale,
    toQueryParam,
    getAssetBase,
    resolveAsset,
    t,
    has,
    applyDom,
    decorateOutboundLinks,
    bindLanguageSwitchers,
  };
})();

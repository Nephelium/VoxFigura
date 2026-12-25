/* ==========================================================================
 * VoxFigura — 「声形海报」 Unified Full-Bleed Editorial & Interactive Runtime
 * 8 cohesive poster chapters:
 *   01–03 Hero Scrollytelling ([i]/[a]/[u], 算 vs swan 6%, full 5:09 琵琶行)
 *   04    Full-Bleed M33 Neural IPA Reader (10 synthesized long phrases)
 *   05    Deep-Indigo Real-Speech Theater (29 Vowels / Animated Continuum / 28 Specimens)
 *   06    Obsidian VoQS Darkroom (14 Spectrograms + Play-Gated Real-Param Glottis)
 *   07    Night-Indigo Core 2.3 M33 9-Model Blueprint
 *   08    Vermilion Download Finale & Bone FAQ
 * ========================================================================== */
(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ASSET_VER = '20261218v114';
  const STAGE_HEAD_VB = '-14.8 -17.6 24.0 26.2';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  /* ---------------- Trilingual i18n & Asset Base Helpers ---------------- */
  const getI18n = () => window.VoxFiguraI18n || null;
  function t(key, params, fallback) {
    const api = getI18n();
    return api ? api.t(key, params, fallback) : (fallback !== undefined ? fallback : key);
  }
  function resolveAsset(url) {
    if (!url) return url;
    const api = getI18n();
    if (api && typeof api.resolveAsset === 'function') return api.resolveAsset(url);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(url)) return url;
    const base = document.documentElement.getAttribute('data-asset-base') || '';
    return base ? (base + url.replace(/^\.\//, '')) : url;
  }
  function i18nReady() {
    const api = getI18n();
    return api && api.ready ? api.ready.catch(() => {}) : Promise.resolve();
  }
  function canvasSansFont() {
    const loc = getI18n()?.getLocale?.() || document.documentElement.lang || 'zh-CN';
    if (loc === 'ja') return '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans JP",sans-serif';
    if (loc === 'en') return '"Inter","Segoe UI",system-ui,sans-serif';
    return '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
  }

  /* ---------------- Lightweight GitHub Pages Visit Beacon ---------------- */
  if (typeof window !== 'undefined' && window.location?.hostname === 'nephelium.github.io') {
    void fetch('https://www.phonetictoolbox.com/voxfigura/stats/gh-view', {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {});
  }

  /* ---------------- Global Audio Coordinator ---------------- */
  const stopHandlers = new Map();
  function registerAudio(id, fn) { stopHandlers.set(id, fn); }
  function stopAllAudio(exceptId) {
    for (const [id, fn] of stopHandlers.entries()) {
      if (id !== exceptId) { try { fn(); } catch { /* noop */ } }
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAllAudio(null); });
  window.addEventListener('pagehide', () => stopAllAudio(null));

  /* ---------------- Cached JSON Loader ---------------- */
  const jsonCache = {};
  function withVer(url) {
    if (!url) return url;
    const resolved = resolveAsset(url);
    if (/^(?:https?:|data:|blob:)/i.test(resolved) || resolved.includes('?v=')) return resolved;
    return `${resolved}${resolved.includes('?') ? '&' : '?'}v=${ASSET_VER}`;
  }
  function loadJSON(url) {
    if (!jsonCache[url]) {
      jsonCache[url] = fetch(withVer(url)).then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(err => { delete jsonCache[url]; throw err; });
    }
    return jsonCache[url];
  }

  function setupCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  const fastCanvasSizeMap = new WeakMap();
  const fastCanvasRO = typeof ResizeObserver === 'function'
    ? new ResizeObserver(entries => {
        for (const e of entries) {
          const r = e.contentRect;
          if (r.width > 0 && r.height > 0) {
            fastCanvasSizeMap.set(e.target, { w: Math.round(r.width), h: Math.round(r.height) });
          }
        }
      })
    : null;
  function setupCanvasFast(canvas) {
    if (!canvas) return null;
    let sz = fastCanvasSizeMap.get(canvas);
    if (!sz) {
      const rect = canvas.getBoundingClientRect();
      const w0 = Math.max(1, Math.round(rect.width));
      const h0 = Math.max(1, Math.round(rect.height));
      sz = { w: w0, h: h0 };
      if (rect.width > 1 && rect.height > 1) {
        fastCanvasSizeMap.set(canvas, sz);
        if (fastCanvasRO) fastCanvasRO.observe(canvas);
      }
    }
    const { w, h } = sz;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h, dpr };
  }

  function drawMiniWave(canvas, peaks, color) {
    const s = setupCanvas(canvas);
    if (!s || !peaks || !peaks.length) return;
    const { ctx, w, h } = s;
    const maxP = Math.max(0.05, ...peaks);
    const step = w / peaks.length;
    ctx.fillStyle = color;
    for (let i = 0; i < peaks.length; i++) {
      const bh = Math.max(2, (peaks[i] / maxP) * (h * 0.86));
      ctx.fillRect(i * step, (h - bh) / 2, Math.max(1.4, step * 0.66), bh);
    }
  }

  /* ==========================================================================
   * FIGURA POSTER VOCAL TRACT SVG RENDERER (Centripetal Catmull-Rom Spline)
   * Shared by Act I–III Hero, Phonetic Explore Live Reader, 29 Vowels, Continuum, Specimens
   * ========================================================================== */
  const JAW_HINGE = [-6.5, 2];
  const RESTING_JAW = -3;
  function rotateJaw([x, y], deg) {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return [JAW_HINGE[0] + c * (x - JAW_HINGE[0]) - s * (y - JAW_HINGE[1]), JAW_HINGE[1] + s * (x - JAW_HINGE[0]) + c * (y - JAW_HINGE[1])];
  }
  function carrySkin(pt, angle, advance) {
    const share = smoothstep(0, 1, (-0.55 - pt[1]) / 1.2) * smoothstep(0, 1, (pt[0] + 0.2) / 3.2);
    if (!share) return pt;
    return rotateJaw([pt[0] + advance * share, pt[1]], (angle - RESTING_JAW) * share);
  }
  const cubicBez = (a, b, c, d, n) => Array.from({ length: n - 1 }, (_, i) => {
    const t = (i + 1) / n, u = 1 - t;
    return [0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
  });
  const unitVec = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const joinCurve = (a, ta, b, tb, n = 8) => {
    const r = Math.hypot(b[0] - a[0], b[1] - a[1]) / 3;
    return cubicBez(a, [a[0] + ta[0] * r, a[1] + ta[1] * r], [b[0] - tb[0] * r, b[1] - tb[1] * r], b, n);
  };

  function chaikin(pts, iterations, closed = false) {
    let out = pts.map(p => [p[0], p[1]]);
    for (let k = 0; k < iterations && out.length > 2; k++) {
      const next = closed ? [] : [out[0]];
      const m = closed ? out.length : out.length - 1;
      for (let i = 0; i < m; i++) {
        const a = out[i], b = out[(i + 1) % out.length];
        next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      if (!closed) next.push(out[out.length - 1]);
      out = next;
    }
    return out;
  }

  function svgPath(pts, close = false) {
    if (!pts || pts.length < 2) return '';
    return 'M' + pts.map(([x, y]) => x.toFixed(2) + ',' + (-y).toFixed(2)).join(' L') + (close ? ' Z' : '');
  }

  function svgSpline(raw) {
    const pts = [];
    for (const p of raw || []) {
      if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.12) pts.push(p);
    }
    const n = pts.length;
    if (n < 4) return svgPath(pts, true);
    const f = p => p[0].toFixed(2) + ',' + (-p[1]).toFixed(2);
    const dist = (a, b) => Math.max(1e-4, Math.hypot(a[0] - b[0], a[1] - b[1]));
    let d = 'M' + f(pts[0]);
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      const d1 = dist(p0, p1), d2 = dist(p1, p2), d3 = dist(p2, p3);
      const s1 = Math.sqrt(d1), s2 = Math.sqrt(d2), s3 = Math.sqrt(d3);
      const b1 = [0, 1].map(k => (d1 * p2[k] - d2 * p0[k] + (2 * d1 + 3 * s1 * s2 + d2) * p1[k]) / (3 * s1 * (s1 + s2)));
      const b2 = [0, 1].map(k => (d3 * p1[k] - d2 * p3[k] + (2 * d3 + 3 * s3 * s2 + d2) * p2[k]) / (3 * s3 * (s3 + s2)));
      d += ' C' + f(b1) + ' ' + f(b2) + ' ' + f(p2);
    }
    return d + ' Z';
  }

  function svgEl(tag, attrs, parent) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (parent) parent.appendChild(n);
    return n;
  }

  let headAtlas = null;
  let headMarks = null;
  const headReady = loadJSON('media/examples/head-atlas.json').then(d => {
    headAtlas = d;
    const mouth = d.outline.map((p, i) => (p[0] > 4 && p[1] > -2.3 && p[1] < 0.45 ? i : -1)).filter(i => i >= 0);
    headMarks = { chin: mouth[0] - 1, nose: mouth[mouth.length - 1] + 1 };
    return d;
  }).catch(() => null);

  function buildFaceOutline(c, ja, jx) {
    if (!headAtlas || !headMarks) return null;
    if (!c?.upper_lip?.length || !c?.lower_lip?.length || !c?.lower_cover?.length) return null;
    const skin = headAtlas.outline.map(p => carrySkin(p, ja ?? -3, jx ?? 0));
    const chin = skin[headMarks.chin], nose = skin[headMarks.nose];
    const upper = c.upper_lip, lower = c.lower_lip, wall = c.lower_cover.slice(0, 5), hyoid = wall[4] || wall[wall.length - 1];
    const upperLim = nose[1] - 0.3, lowerLim = chin[1] + 0.35;
    let upperEnd = upper.length - 1, lowerEnd = lower.length - 1;
    while (upperEnd > 4 && upper[upperEnd][1] > upperLim) upperEnd--;
    while (lowerEnd > 4 && lower[lowerEnd][1] < lowerLim) lowerEnd--;
    let upperCut = upper[upperEnd], upperSeg = upper.slice(0, upperEnd + 1), upperTan = unitVec(upper[upperEnd - 1], upper[upperEnd]);
    if (upperEnd < upper.length - 1 && upper[upperEnd][1] <= upperLim && upper[upperEnd + 1][1] > upperLim) {
      const a = upper[upperEnd], b = upper[upperEnd + 1], dy = b[1] - a[1];
      const f = dy > 1e-6 ? clamp((upperLim - a[1]) / dy, 0, 1) : 0;
      if (f > 1e-3) { upperCut = [a[0] + (b[0] - a[0]) * f, a[1] + dy * f]; upperSeg = [...upperSeg, upperCut]; upperTan = unitVec(a, b); }
    }
    let lowerCut = lower[lowerEnd], lowerSeg = lower.slice(0, lowerEnd + 1), lowerTan = unitVec(lower[lowerEnd], lower[lowerEnd - 1]);
    if (lowerEnd < lower.length - 1 && lower[lowerEnd][1] >= lowerLim && lower[lowerEnd + 1][1] < lowerLim) {
      const a = lower[lowerEnd], b = lower[lowerEnd + 1], dy = b[1] - a[1];
      const f = Math.abs(dy) > 1e-6 ? clamp((lowerLim - a[1]) / dy, 0, 1) : 0;
      if (f > 1e-3) { lowerCut = [a[0] + (b[0] - a[0]) * f, a[1] + dy * f]; lowerSeg = [...lowerSeg, lowerCut]; lowerTan = unitVec(b, a); }
    }
    const front = Math.max(...wall.map(p => p[0])) + 1.2, underX = front + 1.5;
    let under = headMarks.chin;
    while (under > 1 && skin[under - 1][0] > underX) under--;
    let underPt = skin[under], underTail = skin.slice(under, headMarks.chin + 1);
    if (under > 0 && skin[under - 1][0] <= underX && skin[under][0] >= underX) {
      const a = skin[under - 1], b = skin[under], dx = b[0] - a[0];
      const f = dx > 1e-6 ? clamp((underX - a[0]) / dx, 0, 1) : 1;
      if (f < 0.999) { underPt = [a[0] + dx * f, a[1] + (b[1] - a[1]) * f]; underTail = [underPt, ...underTail]; }
    }
    const throat = [front, Math.min(hyoid[1] - 0.9, underPt[1] - 0.6)];
    const nape = skin[skin.length - 1], back = [nape[0] + 0.3, nape[1] - 3];
    const below = [
      [front, -24], throat,
      ...joinCurve(throat, [0, 1], underPt, unitVec(skin[under - 1], skin[under])),
      ...underTail,
      ...joinCurve(chin, unitVec(skin[headMarks.chin - 1], chin), lowerCut, lowerTan),
      ...lowerSeg.slice().reverse(),
    ];
    const above = [
      ...upperSeg,
      ...joinCurve(upperCut, upperTan, nose, unitVec(nose, skin[headMarks.nose + 1])),
      ...skin.slice(headMarks.nose),
      ...joinCurve(nape, unitVec(skin[skin.length - 2], nape), back, [0, -1]),
      back, [back[0], -24],
    ];
    return [...below, ...above];
  }

  function extractAnimFrame(anim, idx) {
    if (!anim?.frames?.length) return null;
    const f = anim.frames[clamp(idx, 0, anim.frames.length - 1)];
    const pts = f.pts || f;
    const contours = {};
    let off = 0;
    const sizes = anim.sizes || anim.part_sizes;
    for (let p = 0; p < anim.parts.length; p++) {
      const cnt = sizes[p];
      const arr = [];
      for (let i = 0; i < cnt; i++) arr.push([pts[off + i * 2], pts[off + i * 2 + 1]]);
      contours[anim.parts[p]] = arr;
      off += cnt * 2;
    }
    return { ja: f.ja ?? -3, jx: f.jx ?? 0, contours };
  }

  function lerpPose(a, b, t) {
    if (!a) return b;
    if (!b || t <= 0) return a;
    if (t >= 1) return b;
    const contours = {};
    for (const key of Object.keys(a.contours)) {
      const pa = a.contours[key], pb = b.contours[key];
      if (!pb || pa.length !== pb.length) { contours[key] = pa; continue; }
      contours[key] = pa.map((pt, i) => [lerp(pt[0], pb[i][0], t), lerp(pt[1], pb[i][1], t)]);
    }
    return { ja: lerp(a.ja ?? -3, b.ja ?? -3, t), jx: lerp(a.jx ?? 0, b.jx ?? 0, t), contours };
  }

  function pchip1(y0, y1, y2, y3, u) {
    const d1 = y2 - y1;
    const d0 = y1 - y0;
    const d2 = y3 - y2;
    const m0 = d0 * d1 > 0 ? (2 * d0 * d1) / (d0 + d1) : 0;
    const m1 = d1 * d2 > 0 ? (2 * d1 * d2) / (d1 + d2) : 0;
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y1 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * y2 + (u3 - u2) * m1;
  }

  function pchipPose(f0, f1, f2, f3, u) {
    if (!f1) return f2;
    if (!f2 || u <= 0) return f1;
    if (u >= 1) return f2;
    const p0 = f0 || f1, p3 = f3 || f2;
    const contours = {};
    for (const key of Object.keys(f1.contours)) {
      const c1 = f1.contours[key], c2 = f2.contours[key];
      if (!c2 || c1.length !== c2.length) { contours[key] = c1; continue; }
      const c0 = p0.contours?.[key]?.length === c1.length ? p0.contours[key] : c1;
      const c3 = p3.contours?.[key]?.length === c1.length ? p3.contours[key] : c2;
      contours[key] = c1.map((pt, i) => [
        pchip1(c0[i][0], pt[0], c2[i][0], c3[i][0], u),
        pchip1(c0[i][1], pt[1], c2[i][1], c3[i][1], u),
      ]);
    }
    return {
      ja: pchip1(p0.ja ?? -3, f1.ja ?? -3, f2.ja ?? -3, p3.ja ?? -3, u),
      jx: pchip1(p0.jx ?? 0, f1.jx ?? 0, f2.jx ?? 0, p3.jx ?? 0, u),
      contours,
    };
  }

  function sampleAnimAtFrac(anim, frac) {
    if (!anim?.frames?.length) return null;
    const n = anim.frames.length;
    if (n === 1) return extractAnimFrame(anim, 0);
    const pos = clamp(frac, 0, 1) * (n - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const u = pos - i0;
    if (u < 1e-4) return extractAnimFrame(anim, i0);
    const f0 = i0 > 0 ? extractAnimFrame(anim, i0 - 1) : null;
    const f1 = extractAnimFrame(anim, i0);
    const f2 = extractAnimFrame(anim, i1);
    const f3 = i1 + 1 < n ? extractAnimFrame(anim, i1 + 1) : null;
    return pchipPose(f0, f1, f2, f3, u);
  }

  function paintFiguraHead(svg, pose, opts = {}) {
    if (!svg || !pose?.contours) return;
    const c = pose.contours;
    const vb = opts.viewBox || '-6.233 -8.857 26 17.98';
    svg.setAttribute('viewBox', vb);
    svg.replaceChildren();
    const root = svgEl('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);

    const outline = buildFaceOutline(c, pose.ja, pose.jx);
    if (outline) {
      svgEl('path', { d: svgSpline(outline), fill: opts.headFill || '#f4ead8', 'fill-opacity': opts.headOpacity ?? 0.95 }, root);
    }
    if (headAtlas?.nasal) {
      const nasal = svgEl('g', { fill: 'none', stroke: '#1c1210', 'stroke-opacity': 0.24, 'stroke-width': 0.036 }, root);
      for (const poly of headAtlas.nasal) svgEl('path', { d: svgPath(poly, true) }, nasal);
    }
    const walls = svgEl('g', { fill: 'none', stroke: '#1c1210' }, root);
    const keep = pts => (pts || []).filter(p => p[1] > -8.6);
    if (c.upper_cover?.length) svgEl('path', { d: svgPath(chaikin(keep(c.upper_cover), 3)), 'stroke-width': 0.075 }, walls);
    if (c.uvula?.length) svgEl('path', { d: svgPath(chaikin(c.uvula, 2)), 'stroke-width': 0.075 }, walls);
    if (c.lower_cover?.length) svgEl('path', { d: svgPath(chaikin(keep(c.lower_cover), 3)), 'stroke-width': 0.05, 'stroke-opacity': 0.55 }, walls);
    if (c.epiglottis?.length) svgEl('path', { d: svgPath(chaikin(c.epiglottis, 2)), 'stroke-width': 0.06, 'stroke-opacity': 0.72 }, walls);

    // Sagittal upper & lower incisor cross-sections (lower incisor moves rigidly with mandible JA/JX)
    const drawIncisor = rawPts => {
      if (!rawPts || rawPts.length < 3) return;
      const last = rawPts[rawPts.length - 1];
      const closedDup = Math.hypot(rawPts[0][0] - last[0], rawPts[0][1] - last[1]) < 0.02;
      const ring = closedDup ? rawPts.slice(0, -1) : rawPts;
      if (ring.length < 3) return;
      svgEl('path', {
        d: svgPath(chaikin(ring, 1, true), true),
        fill: '#fffdf8',
        'fill-opacity': 0.96,
        stroke: '#1c1210',
        'stroke-width': 0.068,
        'stroke-opacity': 0.86,
      }, root);
    };
    drawIncisor(c.upper_teeth);
    drawIncisor(c.lower_teeth);

    const tongues = opts.tongues || (c.tongue?.length ? [{ pts: c.tongue, color: '#e5482b', width: 0.32 }] : []);
    for (const t of tongues) {
      if (!t.pts?.length) continue;
      const attrs = {
        d: svgPath(chaikin(t.pts, 3)),
        fill: 'none',
        stroke: t.color || '#e5482b',
        'stroke-width': t.width ?? 0.32,
        'stroke-opacity': t.opacity ?? 1,
      };
      if (t.dash) attrs['stroke-dasharray'] = t.dash;
      svgEl('path', attrs, root);
    }
  }

  /* ==========================================================================
   * 1. HERO 4-ACT APPLE SCROLLYTELLING ENGINE (#top)
   * ========================================================================== */
  const storyTrack = document.querySelector('#top');
  const headerEl = document.querySelector('#site-header');
  const readProgressEl = document.querySelector('#read-progress');
  const bgVerm = document.querySelector('#bg-vermilion');
  const bgBone = document.querySelector('#bg-bone');
  const bgIndigo = document.querySelector('#bg-indigo');
  const bgDunhuang = document.querySelector('#bg-dunhuang');
  const headWrap = document.querySelector('#story-head-wrap');
  const headSvg = document.querySelector('#story-head-svg');
  const mobileHead1 = document.querySelector('#mobile-head-act1');
  const mobileHead2 = document.querySelector('#mobile-head-act2');
  const mobileHead3 = document.querySelector('#mobile-head-act3');
  const mobileHead4 = document.querySelector('#mobile-head-act4');
  const act1El = document.querySelector('#story-act-1');
  const act2El = document.querySelector('#story-act-2');
  const act3El = document.querySelector('#story-act-3');
  const act4El = document.querySelector('#story-act-4');
  const dockBtns = [...document.querySelectorAll('.dock-btn')];
  const railDots = [...document.querySelectorAll('.chapter-dot')];
  const parallaxHeads = [...document.querySelectorAll('.parallax-head')];
  const prefersReducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  let pipaStage = null;
  let pipaTractBin = null; // Int16Array full-song 20 fps real VTL 2.4 contours
  let bsgStage = null;
  let bsgTractBin = null; // Int16Array sparse-segment 25 fps 3-voice VTL 2.4 contours
  let expAtlas = null;
  let currentStoryAct = 1;
  let act1Cardinal = 'all';
  let act1Interacted = false;
  let dualActiveKey = 'suan';
  let dualFrac = 0.48;
  let dualOverlayOn = true;
  let pipaTime = 62.75;
  let pipaKeyMode = 'note';
  let pipaTrack = 'vocal'; // 'vocal' | 'xiao' | 'pipa' (visual track focus)
  let pipaPlaying = false;
  let pipaSeeking = false;
  let pipaRaf = 0;

  let bsgTime = 191.50;
  let bsgKeyMode = 'note';
  let bsgTrack = 'chorus'; // 'chorus' | 'female' | 'male' | 'harm' | 'solo' | 'plucked' | 'piano'
  let bsgPlaying = false;
  let bsgSeeking = false;
  let bsgRaf = 0;
  let bsgCamCentre = 64;
  let bsgCamRows = 22;
  let bsgCamInited = false;
  let bsgLastFrameTs = 0;

  // Act I audio
  const act1Audio = new Audio();
  act1Audio.preload = 'none';
  registerAudio('act1', () => { act1Audio.pause(); });

  // Act II audio
  const dualAudio = new Audio();
  dualAudio.preload = 'none';
  let dualRaf = 0;
  function stopDualAudio() {
    cancelAnimationFrame(dualRaf);
    dualAudio.pause();
  }
  registerAudio('act2', stopDualAudio);

  // Act III: Pre-rendered Full-Song 《琵琶行》 Audio (default-female, 1=E3, vocal + 洞箫 + 琵琶)
  const pipaAudio = new Audio();
  pipaAudio.preload = 'none';
  function stopPipaPlayback() {
    pipaPlaying = false;
    cancelAnimationFrame(pipaRaf);
    pipaAudio.pause();
    const btn = document.querySelector('#pipa-play-btn');
    if (btn) { btn.setAttribute('aria-pressed', 'false'); btn.textContent = t('hero.act3.play', null, '▶ 播放演唱'); }
  }
  registerAudio('act3-pipa', stopPipaPlayback);
  pipaAudio.addEventListener('ended', stopPipaPlayback);

  // Act IV: Pre-rendered Full-Song 《壁上观》 Dual-Stem Synchronized Audio (Vocal + BGM with live mixer)
  const bsgAudio = new Audio();
  const bsgBgmAudio = new Audio();
  bsgAudio.preload = 'none';
  bsgBgmAudio.preload = 'none';
  let bsgPlayToken = 0;
  let bsgVocalPct = 100;
  let bsgBgmPct = 100;
  let bsgAudioCtx = null;
  let bsgVocalGain = null;
  let bsgBgmGain = null;
  let bsgGraphReady = false;
  let bsgGraphFailed = false;

  function makeSoftClipCurve(n = 4096) {
    const curve = new Float32Array(n);
    const knee = 0.92;
    const head = 1.0 - knee;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      const ax = Math.abs(x);
      if (ax <= knee) {
        curve[i] = x;
      } else {
        const y = knee + head * Math.tanh((ax - knee) / head);
        curve[i] = x < 0 ? -y : y;
      }
    }
    return curve;
  }

  function ensureBsgAudioGraph() {
    if (bsgGraphReady || bsgGraphFailed) return bsgGraphReady;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { bsgGraphFailed = true; return false; }
    try {
      bsgAudioCtx = new Ctx();
      const vocSrc = bsgAudioCtx.createMediaElementSource(bsgAudio);
      const bgmSrc = bsgAudioCtx.createMediaElementSource(bsgBgmAudio);
      bsgVocalGain = bsgAudioCtx.createGain();
      bsgBgmGain = bsgAudioCtx.createGain();
      // Transparent unity-gain soft-ceiling (exact 0 dB loss below 0.92 peak, zero compressor ducking)
      const shaper = bsgAudioCtx.createWaveShaper();
      shaper.curve = makeSoftClipCurve(4096);
      shaper.oversample = '2x';
      vocSrc.connect(bsgVocalGain);
      bgmSrc.connect(bsgBgmGain);
      bsgVocalGain.connect(shaper);
      bsgBgmGain.connect(shaper);
      shaper.connect(bsgAudioCtx.destination);
      bsgGraphReady = true;
      applyBsgMixerGains(true);
      return true;
    } catch {
      bsgGraphFailed = true;
      return false;
    }
  }

  function applyBsgMixerGains(immediate = false) {
    const vGain = clamp(bsgVocalPct / 100, 0, 2);
    const bGain = clamp(bsgBgmPct / 100, 0, 2);
    if (bsgGraphReady && bsgAudioCtx && bsgVocalGain && bsgBgmGain) {
      const now = bsgAudioCtx.currentTime;
      if (immediate) {
        bsgVocalGain.gain.setValueAtTime(vGain, now);
        bsgBgmGain.gain.setValueAtTime(bGain, now);
      } else {
        bsgVocalGain.gain.setTargetAtTime(vGain, now, 0.015);
        bsgBgmGain.gain.setTargetAtTime(bGain, now, 0.015);
      }
      bsgAudio.volume = 1;
      bsgBgmAudio.volume = 1;
    } else {
      bsgAudio.volume = clamp(vGain, 0, 1);
      bsgBgmAudio.volume = clamp(bGain, 0, 1);
    }
    const vLbl = document.querySelector('#bsg-vol-vocal-val');
    const bLbl = document.querySelector('#bsg-vol-bgm-val');
    const vBtn = document.querySelector('#bsg-vol-btn');
    if (vLbl) vLbl.textContent = `${Math.round(bsgVocalPct)}%`;
    if (bLbl) bLbl.textContent = `${Math.round(bsgBgmPct)}%`;
    if (vBtn) vBtn.classList.toggle('is-custom', bsgVocalPct !== 100 || bsgBgmPct !== 100);
  }

  function stopBsgPlayback() {
    bsgPlayToken += 1;
    bsgPlaying = false;
    cancelAnimationFrame(bsgRaf);
    bsgAudio.pause();
    bsgBgmAudio.pause();
    bsgBgmAudio.playbackRate = 1.0;
    const btn = document.querySelector('#bsg-play-btn');
    if (btn) { btn.setAttribute('aria-pressed', 'false'); btn.textContent = t('hero.act4.play', null, '▶ 播放合唱'); }
  }
  registerAudio('act4-bsg', stopBsgPlayback);
  bsgAudio.addEventListener('ended', stopBsgPlayback);
  bsgBgmAudio.addEventListener('ended', () => { if (bsgAudio.ended) stopBsgPlayback(); });

  function readBsgBinFrame(globalIdx) {
    const tm = bsgStage?.tract;
    if (!bsgTractBin || !tm) return null;
    const base = globalIdx * tm.stride;
    if (base < 0 || base + tm.stride > bsgTractBin.length) return null;
    const sc = tm.scale || 100;
    const contours = {};
    for (const [k, v] of Object.entries(tm.staticParts || {})) contours[k] = v;
    let o = base + 3;
    for (let p = 0; p < tm.parts.length; p++) {
      const cnt = tm.sizes[p];
      const arr = new Array(cnt);
      for (let k = 0; k < cnt; k++) {
        arr[k] = [bsgTractBin[o + k * 2] / sc, bsgTractBin[o + k * 2 + 1] / sc];
      }
      contours[tm.parts[p]] = arr;
      o += cnt * 2;
    }
    return { ja: bsgTractBin[base] / sc, jx: bsgTractBin[base + 1] / sc, contours };
  }

  function sampleBsgVoicePose(voiceId, sec) {
    const tm = bsgStage?.tract;
    if (!tm) return null;
    const segs = tm.tracks?.[voiceId];
    if (bsgTractBin && segs?.length) {
      const fPos = sec * (tm.fps || 25);
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        if (fPos >= seg.f0 && fPos <= seg.f0 + seg.count - 1) {
          const local = fPos - seg.f0;
          const i0 = Math.floor(local);
          const i1 = Math.min(seg.count - 1, i0 + 1);
          const u = local - i0;
          if (u < 1e-3 || i0 === i1) return readBsgBinFrame(seg.offset + i0);
          const f0 = i0 > 0 ? readBsgBinFrame(seg.offset + i0 - 1) : null;
          const f1 = readBsgBinFrame(seg.offset + i0);
          const f2 = readBsgBinFrame(seg.offset + i1);
          const f3 = i1 + 1 < seg.count ? readBsgBinFrame(seg.offset + i1 + 1) : null;
          return pchipPose(f0, f1, f2, f3, u);
        }
      }
    }
    if (!bsgTractBin && pipaStage?.poses && bsgStage?.vocals?.[voiceId]) {
      const notes = bsgStage.vocals[voiceId];
      const cur = notes.find(n => sec >= n[0] && sec < n[1]);
      if (cur) return pipaStage.poses[cur[4]] || tm.restPose || pipaStage.poses.v_a;
    }
    return tm.restPose || null;
  }

  function meanCurveDist(a, b) {
    if (!a?.length || !b?.length || a.length !== b.length) return 99;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
    return sum / a.length;
  }

  function offsetPolylineNormal(pts, delta) {
    if (!pts?.length || Math.abs(delta) < 1e-4) return pts;
    const n = pts.length;
    return pts.map((p, i) => {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(n - 1, i + 1)];
      const dx = next[0] - prev[0], dy = next[1] - prev[1];
      const len = Math.hypot(dx, dy) || 1;
      return [p[0] + (-dy / len) * delta, p[1] + (dx / len) * delta];
    });
  }

  function breathePose(pose, sec) {
    if (!pose || prefersReducedMotion()) return pose;
    const wave = Math.sin(sec * 0.35 * Math.PI * 2);
    const dy = wave * 0.05;
    const contours = { ...pose.contours };
    if (contours.tongue) contours.tongue = contours.tongue.map(([x, y]) => [x, y + dy]);
    return { ja: (pose.ja ?? -4.5) + wave * 0.18, jx: pose.jx ?? 0, contours };
  }

  function bsgActiveNote(voiceId, sec, grace = 0) {
    const notes = bsgStage?.vocals?.[voiceId];
    if (!notes?.length) return null;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (sec >= n[0] - grace * 0.4 && sec < n[1] + grace) return n;
    }
    return null;
  }

  function renderHeroHeadForAct(act) {
    if (!headAtlas) return;
    const isNarrow = window.innerWidth <= 1080;
    if (act === 1 && pipaStage?.poses) {
      const pi = pipaStage.poses.v_i, pa = pipaStage.poses.v_a, pu = pipaStage.poses.v_u;
      const basePose = act1Cardinal === 'all' ? pa : (pipaStage.poses[act1Cardinal] || pa);
      const tongues = [];
      const dim = id => (act1Cardinal === 'all' || act1Cardinal === id) ? 1 : 0.16;
      const w = id => (act1Cardinal === id ? 0.38 : 0.29);
      if (pu) tongues.push({ pts: pu.contours.tongue, color: '#d94326', width: w('v_u'), opacity: dim('v_u') });
      if (pa) tongues.push({ pts: pa.contours.tongue, color: '#1b1210', width: w('v_a'), opacity: dim('v_a') });
      if (pi) tongues.push({ pts: pi.contours.tongue, color: '#254ec9', width: w('v_i'), opacity: dim('v_i') });
      if (!isNarrow && headSvg) paintFiguraHead(headSvg, basePose, { headFill: '#f2eadc', headOpacity: 0.96, tongues });
      if (mobileHead1) paintFiguraHead(mobileHead1, basePose, { viewBox: STAGE_HEAD_VB, headFill: '#f2eadc', headOpacity: 0.98, tongues });
    } else if (act === 2 && expAtlas) {
      const rec = expAtlas[dualActiveKey];
      const partner = expAtlas[dualActiveKey === 'suan' ? 'swan' : 'suan'];
      const stA = sampleAnimAtFrac(rec.anim, dualFrac);
      const stB = sampleAnimAtFrac(partner.anim, dualFrac);
      const colA = dualActiveKey === 'suan' ? '#d94326' : '#254ec9';
      const colB = dualActiveKey === 'suan' ? '#254ec9' : '#d94326';
      const tongues = [];
      if (dualOverlayOn && stB) {
        tongues.push({ pts: stB.contours.tongue, color: colB, width: 0.24, dash: '0.32 0.24', opacity: 0.85 });
      }
      if (stA) tongues.push({ pts: stA.contours.tongue, color: colA, width: 0.34, opacity: 1 });
      if (!isNarrow && headSvg) paintFiguraHead(headSvg, stA, { headFill: '#e6dccb', headOpacity: 0.96, tongues });
      if (mobileHead2) paintFiguraHead(mobileHead2, stA, { viewBox: STAGE_HEAD_VB, headFill: '#e6dccb', headOpacity: 0.98, tongues });
      const jaEl = document.querySelector('#dual-ja');
      const lipEl = document.querySelector('#dual-lip');
      if (jaEl && stA) jaEl.textContent = `${stA.ja.toFixed(1)}°`;
      if (lipEl) {
        lipEl.textContent = dualFrac < 0.24
          ? t('hero.act2.phaseS', null, '齿龈成阻 [s]')
          : dualFrac < 0.44
            ? t('hero.act2.phaseW', null, '圆唇前突 [w]')
            : dualFrac < 0.68
              ? (dualActiveKey === 'suan'
                ? t('hero.act2.phaseA', null, '前低展开 [a]')
                : t('hero.act2.phaseOh', null, '后缩圆唇 [ɒ]'))
              : t('hero.act2.phaseN', null, '舌尖抵龈 [n]');
      }
    } else if (act === 3 && pipaStage) {
      let pose = null;
      const tm = pipaStage.tract;
      if (pipaTractBin && tm && tm.frames > 0) {
        const readBinFrame = (fi) => {
          const idx = clamp(fi, 0, tm.frames - 1);
          const base = idx * tm.stride;
          const sc = tm.scale || 100;
          const contours = {};
          for (const [k, v] of Object.entries(tm.staticParts || {})) contours[k] = v;
          let o = base + 3;
          for (let p = 0; p < tm.dynParts.length; p++) {
            const cnt = tm.dynSizes[p];
            const arr = new Array(cnt);
            for (let k = 0; k < cnt; k++) {
              arr[k] = [pipaTractBin[o + k * 2] / sc, pipaTractBin[o + k * 2 + 1] / sc];
            }
            contours[tm.dynParts[p]] = arr;
            o += cnt * 2;
          }
          return { ja: pipaTractBin[base] / sc, jx: pipaTractBin[base + 1] / sc, contours };
        };
        const pos = clamp(pipaTime * tm.fps, 0, tm.frames - 1);
        const i0 = Math.floor(pos);
        const i1 = Math.min(tm.frames - 1, i0 + 1);
        const frac = pos - i0;
        if (frac < 1e-3) {
          pose = readBinFrame(i0);
        } else {
          const f0 = i0 > 0 ? readBinFrame(i0 - 1) : null;
          const f1 = readBinFrame(i0);
          const f2 = readBinFrame(i1);
          const f3 = i1 + 1 < tm.frames ? readBinFrame(i1 + 1) : null;
          pose = pchipPose(f0, f1, f2, f3, frac);
        }
      }
      if (!pose) {
        const notes = pipaStage.vocal;
        const idx = notes.findIndex(n => pipaTime >= n[0] && pipaTime < n[1]);
        const neutral = pipaStage.poses.v_ə || pipaStage.poses.v_a;
        if (idx >= 0) {
          const cur = notes[idx];
          const nxt = notes[Math.min(notes.length - 1, idx + 1)] || cur;
          const dur = Math.max(0.05, cur[1] - cur[0]);
          const u = clamp((pipaTime - cur[0]) / dur, 0, 1);
          const gap = nxt[0] - cur[1];
          const poseA = pipaStage.poses[cur[4]] || neutral;
          const poseB = gap < 0.55 ? (pipaStage.poses[nxt[4]] || poseA) : neutral;
          pose = lerpPose(poseA, poseB, smoothstep(0.66, 1.0, u));
        } else {
          pose = neutral;
        }
      }
      if (!isNarrow && headSvg) {
        paintFiguraHead(headSvg, pose, {
          headFill: '#f4ead8',
          headOpacity: 0.94,
          tongues: [{ pts: pose.contours.tongue, color: '#e5482b', width: 0.34 }],
        });
      } else if (isNarrow && mobileHead3) {
        paintFiguraHead(mobileHead3, pose, {
          viewBox: STAGE_HEAD_VB,
          headFill: '#f4ead8',
          headOpacity: 0.96,
          tongues: [{ pts: pose.contours.tongue, color: '#e5482b', width: 0.34 }],
        });
      }
    } else if (act === 4 && bsgStage) {
      const headKey = `${Math.round(bsgTime * 30)}|${bsgTrack}|${isNarrow ? 1 : 0}`;
      if (headKey === bsgLastHeadKey && bsgPlaying) return;
      bsgLastHeadKey = headKey;
      const restPose = bsgStage.tract?.restPose || pipaStage?.poses?.v_ə || pipaStage?.poses?.v_a;
      if (!restPose) return;
      const nF = bsgActiveNote('female', bsgTime, 0.08);
      const nM = bsgActiveNote('male', bsgTime, 0.08);
      const nH = bsgActiveNote('harm', bsgTime, 0.08);
      const focusedVoice = (bsgTrack === 'female' || bsgTrack === 'male' || bsgTrack === 'harm') ? bsgTrack : null;

      const poseF = nF ? (sampleBsgVoicePose('female', bsgTime) || restPose) : null;
      const poseM = nM ? (sampleBsgVoicePose('male', bsgTime) || restPose) : null;
      const poseH = nH ? (sampleBsgVoicePose('harm', bsgTime) || restPose) : null;

      let basePose = null;
      if (focusedVoice) {
        basePose = (focusedVoice === 'female' ? poseF : focusedVoice === 'male' ? poseM : poseH) || breathePose(restPose, bsgTime);
      } else {
        basePose = poseF || poseM || poseH || breathePose(restPose, bsgTime);
      }

      let tF = poseF?.contours?.tongue || null;
      let tM = poseM?.contours?.tongue || null;
      let tH = poseH?.contours?.tongue || null;
      if (tF && tH && meanCurveDist(tF, tH) < 0.14) tH = offsetPolylineNormal(tH, 0.10);
      if (tF && tM && meanCurveDist(tF, tM) < 0.14) tM = offsetPolylineNormal(tM, -0.10);
      else if (!tF && tM && tH && meanCurveDist(tM, tH) < 0.14) tH = offsetPolylineNormal(tH, 0.10);

      const tongues = [];
      if (focusedVoice) {
        const ghost = (pts, col) => pts && tongues.push({ pts, color: col, width: 0.20, opacity: 0.18 });
        if (focusedVoice !== 'harm') ghost(tH, '#d99526');
        if (focusedVoice !== 'male') ghost(tM, '#1d6fa5');
        if (focusedVoice !== 'female') ghost(tF, '#d94326');
        const mainPts = focusedVoice === 'female' ? tF : focusedVoice === 'male' ? tM : tH;
        if (mainPts) {
          if (focusedVoice === 'harm') {
            tongues.push({ pts: mainPts, color: '#d99526', width: 0.48, opacity: 0.36 });
            tongues.push({ pts: mainPts, color: '#a6630d', width: 0.30, dash: '0.45 0.20', opacity: 1 });
          } else {
            tongues.push({ pts: mainPts, color: focusedVoice === 'female' ? '#d94326' : '#1d6fa5', width: 0.36, opacity: 1 });
          }
        } else if (basePose?.contours?.tongue) {
          tongues.push({ pts: basePose.contours.tongue, color: '#7a6a5e', width: 0.20, opacity: 0.32 });
        }
      } else if (tF || tM || tH) {
        if (tH) {
          tongues.push({ pts: tH, color: '#d99526', width: 0.46, opacity: 0.34 });
          tongues.push({ pts: tH, color: '#a6630d', width: 0.24, dash: '0.42 0.22', opacity: 0.96 });
        }
        if (tM) tongues.push({ pts: tM, color: '#1d6fa5', width: 0.34, opacity: 0.94 });
        if (tF) tongues.push({ pts: tF, color: '#d94326', width: 0.30, opacity: 1 });
      } else if (basePose?.contours?.tongue) {
        tongues.push({ pts: basePose.contours.tongue, color: '#7a6a5e', width: 0.20, opacity: 0.32 });
      }

      if (!isNarrow && headSvg) {
        paintFiguraHead(headSvg, basePose, {
          headFill: '#f4ead8',
          headOpacity: 0.95,
          tongues,
        });
      } else if (isNarrow && mobileHead4) {
        paintFiguraHead(mobileHead4, basePose, {
          viewBox: STAGE_HEAD_VB,
          headFill: '#f4ead8',
          headOpacity: 0.96,
          tongues,
        });
      }
    }
  }

  /* ---- Act III Interactive Pipa Xing Canvas Piano Roll + Whole-Song Overview ---- */
  const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const JIANPU_DEG = { 0: '1', 2: '2', 4: '3', 5: '4', 7: '5', 9: '6', 11: '7' };
  function pipaKeyText(midi) {
    if (pipaKeyMode === 'note') return { text: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1), dots: 0 };
    if (pipaKeyMode === 'hz') return { text: String(Math.round(440 * 2 ** ((midi - 69) / 12))), dots: 0 };
    const tonic = (pipaStage?.tonicMidi ?? 52) + 12;
    const rel = midi - tonic;
    const pc = ((rel % 12) + 12) % 12;
    return { text: JIANPU_DEG[pc] ?? ('♯' + JIANPU_DEG[pc - 1]), dots: Math.floor(rel / 12) };
  }

  function drawPipaStage() {
    if (!pipaStage) return;
    const rollCanvas = document.querySelector('#pipa-roll-canvas');
    const ovCanvas = document.querySelector('#pipa-overview-canvas');
    const s = setupCanvas(rollCanvas);
    if (!s) return;
    const { ctx, w, h } = s;

    const span = w < 520 ? 3.8 : 6.2;
    const t0 = pipaTime - span * 0.34;
    const vocalNotes = pipaStage.vocal || [];
    const xiaoNotes = pipaStage.xiao || [];
    const pipaNotes = pipaStage.pipa || [];
    const focusNotes = pipaTrack === 'xiao' ? xiaoNotes : pipaTrack === 'pipa' ? pipaNotes : vocalNotes;
    const visibleVocal = vocalNotes.filter(n => n[1] > t0 && n[0] < t0 + span);
    const visibleFocus = focusNotes.filter(n => n[1] > t0 && n[0] < t0 + span);

    // Track-aware pitch centre (follows currently selected display track smoothly)
    let sw = 0, sp = 0;
    const tc = t0 + span * 0.5;
    const srcForCentre = visibleFocus.length ? focusNotes : (xiaoNotes.length ? xiaoNotes : vocalNotes);
    for (const n of srcForCentre) {
      const d = ((n[0] + n[1]) * 0.5 - tc) / 3.0;
      if (Math.abs(d) > 3.2) continue;
      const wg = Math.max(0.1, n[1] - n[0]) * Math.exp(-d * d);
      sw += wg; sp += wg * n[2];
    }
    const rows = 14;
    let centre = sw > 0 ? sp / sw : 72;
    if (visibleFocus.length) {
      const vmin = Math.min(...visibleFocus.map(n => n[2]));
      const vmax = Math.max(...visibleFocus.map(n => n[2]));
      const half = rows / 2 - 1.3;
      if (vmax - vmin <= half * 2) centre = clamp(centre, vmax - half, vmin + half);
      else centre = (vmin + vmax) / 2;
    }
    const top = Math.round(centre) + rows / 2 - 0.5;
    const keyW = Math.round(clamp(w * 0.115, 52, 86));
    const blackW = Math.round(keyW * 0.72);
    const gx0 = keyW + 6, gx1 = w;
    const rowH = h / rows;
    const gx = sec => gx0 + ((sec - t0) / span) * (gx1 - gx0);
    const gy = midi => (top - midi - 0.5) * rowH;
    const isBlack = midi => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
    const kLo = Math.floor(top - rows - 1), kHi = Math.ceil(top + 1);

    for (let k = kLo; k <= kHi; k++) {
      if (isBlack(k)) { ctx.fillStyle = 'rgba(10, 16, 34, 0.58)'; ctx.fillRect(gx0, gy(k), gx1 - gx0, rowH); }
    }
    ctx.strokeStyle = 'rgba(244, 234, 216, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = kLo; k <= kHi; k++) { ctx.moveTo(gx0, gy(k)); ctx.lineTo(gx1, gy(k)); }
    for (let sec = Math.ceil(t0 * 2) / 2; sec < t0 + span; sec += 0.5) {
      ctx.moveTo(gx(sec), 0); ctx.lineTo(gx(sec), h);
    }
    ctx.stroke();

    // Piano keys + labels
    for (let k = kLo; k <= kHi; k++) {
      if (isBlack(k)) continue;
      ctx.fillStyle = 'rgba(244, 234, 216, 0.92)';
      ctx.fillRect(0, gy(k) + 0.5, keyW, rowH - 1);
    }
    for (let k = kLo; k <= kHi; k++) {
      if (!isBlack(k)) continue;
      ctx.fillStyle = '#1c1210';
      ctx.fillRect(0, gy(k) + 1.5, blackW, rowH - 3);
    }
    const baseSize = Math.round(clamp(rowH * 0.54, 10, 15));
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = kLo; k <= kHi; k++) {
      const { text, dots } = pipaKeyText(k);
      const bk = isBlack(k);
      const sz = dots ? Math.round(baseSize * 0.86) : baseSize;
      ctx.font = `700 ${sz}px ${pipaKeyMode === 'hz' ? 'VoxMono,monospace' : canvasSansFont()}`;
      ctx.fillStyle = bk ? 'rgba(244, 234, 216, 0.94)' : '#1c1210';
      const x = bk ? blackW - 4 : keyW - 5;
      const y = gy(k) + rowH / 2 + (dots > 0 ? rowH * 0.08 : dots < 0 ? -rowH * 0.08 : 0);
      ctx.fillText(text, x, y, bk ? blackW - 7 : keyW - 8);
      if (dots) {
        const dw = ctx.measureText(text.replace(/^♯/, '')).width;
        const r = clamp(rowH * 0.075, 1.3, 2.2);
        for (let i = 0; i < Math.abs(dots); i++) {
          const dy = dots > 0 ? y - sz * 0.48 - r - i * r * 2.2 : y + sz * 0.48 + r + i * r * 2.2;
          ctx.beginPath(); ctx.arc(x - dw / 2, dy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    ctx.save();
    ctx.beginPath(); ctx.rect(gx0, 0, gx1 - gx0, h); ctx.clip();

    // Helper to draw a track as muted background ghost or highlighted foreground focus
    const drawGhostTrack = (list, fill) => {
      ctx.fillStyle = fill;
      for (const n of list) {
        if (n[1] <= t0 || n[0] >= t0 + span) continue;
        ctx.fillRect(gx(n[0]) + 1, gy(n[2]) + 3, Math.max(3, gx(n[1]) - gx(n[0]) - 2), rowH - 6);
      }
    };

    let activeNote = null;
    for (const n of visibleVocal) {
      if (n[0] <= pipaTime && pipaTime < n[1]) { activeNote = n; break; }
    }

    if (pipaTrack === 'vocal') {
      drawGhostTrack(xiaoNotes, 'rgba(96, 165, 250, 0.20)');
      drawGhostTrack(pipaNotes, 'rgba(245, 184, 112, 0.14)');
      for (const n of visibleVocal) {
        const active = n[0] <= pipaTime && pipaTime < n[1];
        const x = gx(n[0]) + 1.5, wn = Math.max(6, gx(n[1]) - gx(n[0]) - 3);
        ctx.fillStyle = active ? '#e5482b' : '#f4ead8';
        ctx.globalAlpha = n[1] <= pipaTime ? 0.55 : 1;
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + 2, wn, rowH - 4, Math.min(5, rowH * 0.28));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const pathPts = [];
      for (const n of visibleVocal) {
        const yc = gy(n[2]) + rowH / 2;
        pathPts.push([gx(n[0]) + 3, yc], [gx(n[1]) - 3, yc]);
      }
      if (pathPts.length > 1) {
        const sm = chaikin(pathPts, 3);
        ctx.strokeStyle = '#e5482b';
        ctx.lineWidth = 2.6;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        sm.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
      ctx.font = `700 ${Math.round(clamp(rowH * 0.85, 13, 21))}px "FZQingKeBenYueSongS-R-GB","VoxDisplay","Noto Serif SC",serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      for (const n of visibleVocal) {
        if (!n[3]) continue;
        ctx.fillStyle = '#f4ead8';
        ctx.globalAlpha = n[1] <= pipaTime ? 0.58 : 1;
        ctx.fillText(n[3], (gx(n[0]) + gx(n[1])) / 2, gy(n[2]) - 4);
      }
      ctx.globalAlpha = 1;
    } else if (pipaTrack === 'xiao') {
      drawGhostTrack(vocalNotes, 'rgba(244, 234, 216, 0.14)');
      drawGhostTrack(pipaNotes, 'rgba(245, 184, 112, 0.12)');
      for (const n of visibleFocus) {
        const active = n[0] <= pipaTime && pipaTime < n[1];
        const x = gx(n[0]) + 1.5, wn = Math.max(6, gx(n[1]) - gx(n[0]) - 3);
        ctx.fillStyle = active ? '#93c5fd' : '#3b82f6';
        ctx.globalAlpha = n[1] <= pipaTime ? 0.48 : 0.92;
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + 2, wn, rowH - 4, Math.min(5, rowH * 0.28));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const xPts = [];
      for (const n of visibleFocus) {
        const yc = gy(n[2]) + rowH / 2;
        xPts.push([gx(n[0]) + 3, yc], [gx(n[1]) - 3, yc]);
      }
      if (xPts.length > 1) {
        const sm = chaikin(xPts, 2);
        ctx.strokeStyle = '#93c5fd';
        ctx.lineWidth = 2.2;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        sm.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    } else {
      drawGhostTrack(vocalNotes, 'rgba(244, 234, 216, 0.14)');
      drawGhostTrack(xiaoNotes, 'rgba(96, 165, 250, 0.14)');
      for (const n of visibleFocus) {
        const active = n[0] <= pipaTime && pipaTime < n[1];
        const x = gx(n[0]) + 1.5, wn = Math.max(5, gx(n[1]) - gx(n[0]) - 3);
        ctx.fillStyle = active ? '#fde68a' : '#f5b870';
        ctx.globalAlpha = n[1] <= pipaTime ? 0.48 : 0.94;
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + 2.5, wn, rowH - 5, Math.min(4, rowH * 0.24));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Playhead
    const px = gx(pipaTime);
    ctx.strokeStyle = pipaTrack === 'xiao' ? 'rgba(147, 197, 253, 0.92)' : pipaTrack === 'pipa' ? 'rgba(253, 230, 138, 0.92)' : 'rgba(229, 72, 43, 0.88)';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    ctx.restore();

    // Update live lyric & IPA caption below piano roll
    const chEl = document.querySelector('#pipa-char');
    const ipaEl = document.querySelector('#pipa-ipa');
    const phEl = document.querySelector('#pipa-phrase');
    if (pipaTrack === 'xiao' || pipaTrack === 'pipa') {
      const instNote = visibleFocus.find(n => n[0] <= pipaTime && pipaTime < n[1]);
      if (chEl) chEl.textContent = pipaTrack === 'xiao' ? t('hero.act3.xiaoBadge', null, '箫') : t('hero.act3.pipaBadge', null, '琶');
      if (ipaEl) ipaEl.textContent = instNote ? pipaKeyText(instNote[2]).text : '♪';
      if (phEl) {
        const ph = pipaStage.phrases.find(p => pipaTime >= p[0] - 0.3 && pipaTime <= p[1] + 0.4);
        const tag = pipaTrack === 'xiao'
          ? t('hero.act3.xiaoTrackTag', null, '洞箫伴奏与间奏轨')
          : t('hero.act3.pipaTrackTag', null, '琵琶弹挑与轮指轨');
        phEl.textContent = ph ? `${tag} · ${ph[2]}` : `${tag} · ${t('hero.act3.instInterlude', null, '器乐间奏')}`;
      }
    } else {
      if (activeNote) {
        let displayChar = activeNote[3];
        if (!displayChar) {
          const ci = vocalNotes.indexOf(activeNote);
          for (let i = ci; i >= 0; i--) { if (vocalNotes[i][3]) { displayChar = vocalNotes[i][3]; break; } }
        }
        if (chEl && displayChar) chEl.textContent = displayChar;
        if (ipaEl) ipaEl.textContent = activeNote[5] || '';
      } else if (!visibleVocal.length) {
        if (chEl) chEl.textContent = '♪';
        if (ipaEl) ipaEl.textContent = t('hero.act3.interludeShort', null, '间奏');
      }
      if (phEl) {
        const ph = pipaStage.phrases.find(p => pipaTime >= p[0] - 0.3 && pipaTime <= p[1] + 0.4);
        phEl.textContent = ph ? ph[2] : t('hero.act3.interludeFull', null, '洞箫 · 琵琶器乐间奏');
      }
    }

    // Bottom Whole-Song Fine F0 Contour = Integrated Draggable Progress Bar (0:00 .. 5:09)
    const st0 = pipaStage.songStart, st1 = pipaStage.songEnd;
    const fmt = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    const curLbl = document.querySelector('#pipa-time-cur');
    const endLbl = document.querySelector('#pipa-time-end');
    if (curLbl) curLbl.textContent = fmt(pipaTime);
    if (endLbl) endLbl.textContent = fmt(st1);
    if (ovCanvas) ovCanvas.setAttribute('aria-valuenow', String(Math.round(pipaTime)));

    const ov = setupCanvas(ovCanvas);
    if (ov) {
      const { ctx: octx, w: ow, h: oh } = ov;
      const oPts = pipaStage.overview || [];
      const voicedM = oPts.filter(p => p[1] !== null && Number.isFinite(p[1])).map(p => p[1]);
      const loM = voicedM.length ? Math.min(...voicedM) : 52;
      const hiM = voicedM.length ? Math.max(...voicedM) : 86;
      const ox = sec => 6 + ((sec - st0) / Math.max(1, st1 - st0)) * (ow - 12);
      const oy = m => oh - 7 - ((m - loM) / Math.max(1, hiM - loM)) * (oh - 14);
      const pxNow = ox(pipaTime);

      // Subtle baseline track along bottom of the F0 wave bar
      octx.strokeStyle = 'rgba(244, 234, 216, 0.14)';
      octx.lineWidth = 2;
      octx.lineCap = 'round';
      octx.beginPath(); octx.moveTo(6, oh - 4); octx.lineTo(ow - 6, oh - 4); octx.stroke();

      octx.strokeStyle = 'rgba(229, 72, 43, 0.72)';
      octx.beginPath(); octx.moveTo(6, oh - 4); octx.lineTo(Math.max(6, pxNow), oh - 4); octx.stroke();

      const strokeF0Segments = () => {
        octx.beginPath();
        let penDown = false;
        let prevT = -999;
        for (let i = 0; i < oPts.length; i++) {
          const [t, m] = oPts[i];
          if (m === null || !Number.isFinite(m) || t - prevT > 0.45) {
            penDown = false;
            if (m === null || !Number.isFinite(m)) continue;
          }
          const x = ox(t), y = oy(m);
          if (!penDown) { octx.moveTo(x, y); penDown = true; }
          else octx.lineTo(x, y);
          prevT = t;
        }
        octx.stroke();
      };

      // Unplayed fine F0 curve
      octx.strokeStyle = 'rgba(244, 234, 216, 0.44)';
      octx.lineWidth = 1.45;
      octx.lineJoin = 'round';
      strokeF0Segments();

      // Played vermilion F0 curve (clipped cleanly at playhead)
      octx.save();
      octx.beginPath(); octx.rect(0, 0, Math.max(0, pxNow), oh); octx.clip();
      octx.strokeStyle = '#ef5a3c';
      octx.lineWidth = 1.85;
      strokeF0Segments();
      octx.restore();

      // Draggable viewport window frame (red box)
      const wx = clamp(ox(t0), 2, ow - 10);
      const wr = clamp(ox(t0 + span), wx + 8, ow - 2);
      octx.fillStyle = pipaSeeking ? 'rgba(229, 72, 43, 0.30)' : 'rgba(229, 72, 43, 0.18)';
      octx.strokeStyle = pipaSeeking ? '#ff7a5c' : 'rgba(229, 72, 43, 0.94)';
      octx.lineWidth = pipaSeeking ? 1.8 : 1.3;
      octx.beginPath(); octx.roundRect(wx, 2, wr - wx, oh - 6, 4); octx.fill(); octx.stroke();

      // Crisp playhead needle + thumb handle inside the red box
      octx.strokeStyle = '#f4ead8';
      octx.lineWidth = 1.5;
      octx.beginPath(); octx.moveTo(pxNow, 3); octx.lineTo(pxNow, oh - 4); octx.stroke();
      octx.fillStyle = '#f4ead8';
      octx.strokeStyle = '#e5482b';
      octx.lineWidth = 2;
      octx.beginPath(); octx.arc(pxNow, oh - 4, pipaSeeking ? 4.5 : 3.6, 0, Math.PI * 2); octx.fill(); octx.stroke();
    }
  }

  function tickPipa() {
    if (!pipaPlaying || !pipaStage) return;
    if (!pipaSeeking && !pipaAudio.paused && Number.isFinite(pipaAudio.currentTime)) {
      pipaTime = clamp(pipaAudio.currentTime, pipaStage.songStart, pipaStage.songEnd);
    }
    drawPipaStage();
    if (currentStoryAct === 3 || window.innerWidth <= 1080) renderHeroHeadForAct(3);
    pipaRaf = requestAnimationFrame(tickPipa);
  }

  function togglePipaPlay() {
    if (!pipaStage) return;
    if (pipaPlaying) { stopPipaPlayback(); return; }
    stopAllAudio('act3-pipa');
    pipaPlaying = true;
    const btn = document.querySelector('#pipa-play-btn');
    if (btn) { btn.setAttribute('aria-pressed', 'true'); btn.textContent = t('hero.act3.pause', null, '❚❚ 暂停演唱'); }
    const targetSrc = withVer(pipaStage.audio || 'media/examples/pipa-xing-full.mp3');
    const needLoad = !pipaAudio.src || !pipaAudio.src.includes(pipaStage.audio || 'pipa-xing-full.mp3');
    const seekAndPlay = () => {
      try {
        const maxT = Number.isFinite(pipaAudio.duration) && pipaAudio.duration > 1 ? pipaAudio.duration - 0.1 : pipaStage.songEnd;
        pipaAudio.currentTime = clamp(pipaTime, 0, maxT);
      } catch { /* noop */ }
      pipaAudio.play().then(() => {
        pipaRaf = requestAnimationFrame(tickPipa);
      }).catch(stopPipaPlayback);
    };
    if (needLoad) {
      pipaAudio.src = targetSrc;
      pipaAudio.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      pipaAudio.load();
    } else {
      seekAndPlay();
    }
  }

  /* ---- Act IV Interactive 《壁上观》 High-Tang Multi-Track Chorus Stage ---- */
  function bsgTonicAt(sec) {
    const ch = bsgStage?.tonicChanges;
    if (!ch?.length) return bsgStage?.tonicMidi ?? 53;
    let tonic = ch[0][1];
    for (let i = 0; i < ch.length; i++) {
      if (sec >= ch[i][0] - 0.02) tonic = ch[i][1];
    }
    return tonic;
  }

  function bsgKeyText(midi, sec = bsgTime) {
    if (bsgKeyMode === 'note') return { text: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1), dots: 0 };
    if (bsgKeyMode === 'hz') return { text: String(Math.round(440 * 2 ** ((midi - 69) / 12))), dots: 0 };
    const tonic = bsgTonicAt(sec) + 12;
    const rel = midi - tonic;
    const pc = ((rel % 12) + 12) % 12;
    return { text: JIANPU_DEG[pc] ?? ('♯' + JIANPU_DEG[pc - 1]), dots: Math.floor(rel / 12) };
  }

  function bsgRegionAt(trackName, sec) {
    const regs = bsgStage?.instrumentRegions?.[trackName];
    if (!regs?.length) return null;
    for (let i = 0; i < regs.length; i++) {
      if (sec >= regs[i][0] && sec < regs[i][1]) return regs[i][2];
    }
    return sec < regs[0][0] ? regs[0][2] : regs[regs.length - 1][2];
  }

  function bsgInstShortLabel(id) {
    if (id === 'xiao') return t('hero.act4.instBadgeXiao', null, '箫');
    if (id === 'dizi') return t('hero.act4.instBadgeDizi', null, '笛');
    if (id === 'erhu') return t('hero.act4.instBadgeErhu', null, '胡');
    if (id === 'guzheng') return t('hero.act4.instBadgeGuzheng', null, '筝');
    if (id === 'pipa') return t('hero.act4.instBadgePipa', null, '琵');
    return '';
  }

  function bsgInstFullLabel(id) {
    if (id === 'xiao') return t('hero.act4.instXiao', null, '洞箫');
    if (id === 'dizi') return t('hero.act4.instDizi', null, '竹笛');
    if (id === 'erhu') return t('hero.act4.instErhu', null, '二胡');
    if (id === 'guzheng') return t('hero.act4.instGuzheng', null, '古筝');
    if (id === 'pipa') return t('hero.act4.instPipa', null, '琵琶');
    return '';
  }

  function resolveBsgNoteChar(notes, note) {
    if (!note) return '';
    if (note[3]) return note[3];
    const idx = notes.indexOf(note);
    for (let i = idx; i >= 0; i--) {
      if (notes[i][3]) return notes[i][3];
    }
    return '';
  }

  function setHighlightedPhrase(el, phraseText, targetChar, occIdx) {
    if (!el) return;
    el.replaceChildren();
    if (!phraseText) return;
    if (!targetChar) {
      el.textContent = phraseText;
      return;
    }
    let pos = -1;
    let seen = 0;
    for (let i = 0; i < phraseText.length; i++) {
      if (phraseText[i] === targetChar) {
        pos = i;
        if (seen === occIdx) break;
        seen++;
      }
    }
    if (pos < 0) {
      el.textContent = phraseText;
      return;
    }
    if (pos > 0) el.appendChild(document.createTextNode(phraseText.slice(0, pos)));
    const mk = document.createElement('mark');
    mk.textContent = phraseText[pos];
    el.appendChild(mk);
    if (pos + 1 < phraseText.length) el.appendChild(document.createTextNode(phraseText.slice(pos + 1)));
  }

  let bsgLastHeadKey = '';
  let bsgDom = null;
  let bsgLastDom = {};
  let bsgOvCache = null;

  function getBsgDom() {
    if (bsgDom) return bsgDom;
    const ensEl = document.querySelector('#bsg-ensemble');
    bsgDom = {
      rollCanvas: document.querySelector('#bsg-roll-canvas'),
      ovCanvas: document.querySelector('#bsg-overview-canvas'),
      vFemale: document.querySelector('[data-bsg-voice="female"]'),
      vHarm: document.querySelector('[data-bsg-voice="harm"]'),
      vMale: document.querySelector('[data-bsg-voice="male"]'),
      soloSub: document.querySelector('#bsg-solo-sub'),
      pluckedSub: document.querySelector('#bsg-plucked-sub'),
      chEl: document.querySelector('#bsg-char'),
      ipaEl: document.querySelector('#bsg-ipa'),
      phEl: document.querySelector('#bsg-phrase'),
      ensEl,
      texLbl: document.querySelector('#bsg-texture-lbl'),
      ensVpF: ensEl?.querySelector('.vp-female') || null,
      ensVpH: ensEl?.querySelector('.vp-harm') || null,
      ensVpM: ensEl?.querySelector('.vp-male') || null,
      vpF: document.querySelector('#bsg-vp-f'),
      vpH: document.querySelector('#bsg-vp-h'),
      vpM: document.querySelector('#bsg-vp-m'),
      curLbl: document.querySelector('#bsg-time-cur'),
      endLbl: document.querySelector('#bsg-time-end'),
    };
    return bsgDom;
  }

  function bsgVisibleSlice(arr, t0, t1) {
    const n = arr.length;
    if (!n) return [];
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid][0] < t1) lo = mid + 1;
      else hi = mid;
    }
    const endIdx = lo;
    // Scan backwards from endIdx until note starts too early (max note duration < 14s)
    const out = [];
    for (let i = endIdx - 1; i >= 0; i--) {
      const item = arr[i];
      if (item[1] > t0) out.push(item);
      else if (t0 - item[0] > 14) break;
    }
    out.reverse();
    return out;
  }

  function ensureBsgOvCache(ow, oh, dpr, st0, st1, modT) {
    const key = `${ow}x${oh}@${dpr}|${st0}|${st1}`;
    if (bsgOvCache && bsgOvCache.key === key && bsgOvCache.stage === bsgStage) return bsgOvCache;
    const makeLayer = (isPlayed) => {
      const c = document.createElement('canvas');
      c.width = Math.round(ow * dpr);
      c.height = Math.round(oh * dpr);
      const octx = c.getContext('2d');
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const ox = sec => 6 + ((sec - st0) / Math.max(1, st1 - st0)) * (ow - 12);
      const loM = 44, hiM = 79;
      const bandH = 8;
      const oy = m => (oh - 7) - ((m - loM) / Math.max(1, hiM - loM)) * (oh - bandH - 12);

      if (!isPlayed) {
        const secs = bsgStage.sections || [];
        for (const [ss, se, kind] of secs) {
          const xA = ox(ss), xB = ox(se), sw = Math.max(1.5, xB - xA);
          if (kind === 'trio') {
            octx.fillStyle = 'rgba(235, 185, 82, 0.14)';
            octx.fillRect(xA, bandH + 2, sw, oh - bandH - 6);
            octx.fillStyle = '#ffe399'; octx.fillRect(xA, 2, sw, 2.5);
            octx.fillStyle = '#ef5a3c'; octx.fillRect(xA, 4.5, sw, 3);
            octx.fillStyle = '#4cb3dc'; octx.fillRect(xA, 7.5, sw, 2.5);
          } else if (kind === 'duet') {
            octx.fillStyle = 'rgba(239, 90, 60, 0.80)'; octx.fillRect(xA, 2, sw, 4);
            octx.fillStyle = 'rgba(76, 179, 220, 0.80)'; octx.fillRect(xA, 6, sw, 4);
          } else if (kind === 'female') {
            octx.fillStyle = 'rgba(239, 90, 60, 0.72)'; octx.fillRect(xA, 2, sw, bandH);
          } else if (kind === 'male') {
            octx.fillStyle = 'rgba(76, 179, 220, 0.72)'; octx.fillRect(xA, 2, sw, bandH);
          } else {
            octx.fillStyle = 'rgba(244, 234, 216, 0.10)'; octx.fillRect(xA, 3, sw, bandH - 2);
          }
        }
        if (modT) {
          const mx = ox(modT);
          octx.strokeStyle = 'rgba(235, 185, 82, 0.55)';
          octx.lineWidth = 1;
          octx.beginPath(); octx.moveTo(mx, bandH + 2); octx.lineTo(mx, oh - 5); octx.stroke();
        }
        octx.strokeStyle = 'rgba(244, 234, 216, 0.14)';
        octx.lineWidth = 2; octx.lineCap = 'round';
        octx.beginPath(); octx.moveTo(6, oh - 4); octx.lineTo(ow - 6, oh - 4); octx.stroke();
      } else {
        octx.strokeStyle = 'rgba(235, 185, 82, 0.82)';
        octx.lineWidth = 2; octx.lineCap = 'round';
        octx.beginPath(); octx.moveTo(6, oh - 4); octx.lineTo(ow - 6, oh - 4); octx.stroke();
      }

      const traceCurve = (pts, col, lw) => {
        if (!pts?.length) return;
        octx.strokeStyle = col;
        octx.lineWidth = lw;
        octx.lineJoin = 'round';
        octx.beginPath();
        let pen = false, prevT = -999;
        for (let i = 0; i < pts.length; i++) {
          const [pt, m] = pts[i];
          if (m === null || !Number.isFinite(m) || pt - prevT > 0.55) {
            pen = false;
            if (m === null || !Number.isFinite(m)) continue;
          }
          const x = ox(pt), y = oy(m);
          if (!pen) { octx.moveTo(x, y); pen = true; }
          else octx.lineTo(x, y);
          prevT = pt;
        }
        octx.stroke();
      };
      if (!isPlayed) {
        traceCurve(bsgStage.overview?.male, 'rgba(76, 179, 220, 0.44)', 1.25);
        traceCurve(bsgStage.overview?.harm, 'rgba(235, 185, 82, 0.50)', 1.25);
        traceCurve(bsgStage.overview?.female, 'rgba(244, 234, 216, 0.48)', 1.4);
      } else {
        traceCurve(bsgStage.overview?.male, '#6dd3f5', 1.6);
        traceCurve(bsgStage.overview?.harm, '#ffe399', 1.6);
        traceCurve(bsgStage.overview?.female, '#ef5a3c', 1.75);
      }
      return c;
    };
    bsgOvCache = { key, stage: bsgStage, unplayed: makeLayer(false), played: makeLayer(true) };
    return bsgOvCache;
  }

  function drawBsgStage() {
    if (!bsgStage) return;
    const dom = getBsgDom();
    const rollCanvas = dom.rollCanvas;
    const ovCanvas = dom.ovCanvas;
    const s = setupCanvasFast(rollCanvas);
    if (!s) return;
    const { ctx, w, h } = s;

    const span = w < 520 ? 3.8 : 6.0;
    const t0 = bsgTime - span * 0.34;
    const t1 = t0 + span;

    const fNotes = bsgStage.vocals?.female || [];
    const mNotes = bsgStage.vocals?.male || [];
    const hNotes = bsgStage.vocals?.harm || [];
    const soloNotes = bsgStage.instruments?.solo || [];
    const pluckedNotes = bsgStage.instruments?.plucked || [];
    const pianoNotes = bsgStage.instruments?.piano || [];

    const visF = bsgVisibleSlice(fNotes, t0, t1);
    const visM = bsgVisibleSlice(mNotes, t0, t1);
    const visH = bsgVisibleSlice(hNotes, t0, t1);
    const visSolo = bsgVisibleSlice(soloNotes, t0, t1);
    const visPlucked = bsgVisibleSlice(pluckedNotes, t0, t1);
    const visPiano = bsgVisibleSlice(pianoNotes, t0, t1);

    // Dynamic adaptive camera (centre & pitch span)
    const nowTs = performance.now();
    let targetCentre = bsgCamCentre;
    let targetRows = 16;
    const fitRange = (arr, minRows, maxRows, pad = 4.5, fallbackCentre = 64) => {
      if (!arr.length) return { c: fallbackCentre, r: minRows };
      let lo = 999, hi = -999;
      for (let i = 0; i < arr.length; i++) {
        const m = arr[i][2];
        if (m < lo) lo = m;
        if (m > hi) hi = m;
      }
      return { c: (lo + hi) * 0.5, r: clamp(hi - lo + pad, minRows, maxRows) };
    };

    if (bsgTrack === 'chorus') {
      const voiceBuckets = [visF, visM, visH].filter(b => b.length > 0);
      if (voiceBuckets.length >= 2) {
        const merged = [...visF, ...visM, ...visH];
        const maxR = h < 320 ? 22 : 26;
        const fr = fitRange(merged, 16, maxR, 5.2, 64);
        targetCentre = fr.c;
        targetRows = fr.r;
      } else if (voiceBuckets.length === 1) {
        const fr = fitRange(voiceBuckets[0], 15, 18, 4.5, 64);
        targetCentre = fr.c;
        targetRows = fr.r;
      } else {
        const fb = visSolo.length ? visSolo : (visPlucked.length ? visPlucked : visPiano);
        const fr = fitRange(fb, 16, 22, 4.5, 65);
        targetCentre = fr.c;
        targetRows = fr.r;
      }
    } else if (bsgTrack === 'piano') {
      const fr = fitRange(visPiano, 24, h < 320 ? 28 : 34, 4.0, 58);
      targetCentre = fr.c;
      targetRows = fr.r;
    } else {
      const mapTrack = {
        female: visF,
        male: visM,
        harm: visH,
        solo: visSolo,
        plucked: visPlucked,
      };
      const focusVis = mapTrack[bsgTrack] || visF;
      const fallback = bsgTrack === 'male' ? 55 : bsgTrack === 'harm' ? 65 : 68;
      const fr = fitRange(focusVis, 15, 22, 4.5, fallback);
      targetCentre = fr.c;
      targetRows = fr.r;
    }

    if (!bsgCamInited || bsgSeeking || !bsgPlaying || prefersReducedMotion()) {
      bsgCamCentre = targetCentre;
      bsgCamRows = targetRows;
      bsgCamInited = true;
    } else {
      const dt = clamp((nowTs - (bsgLastFrameTs || nowTs)) / 1000, 0.008, 0.1);
      const alpha = 1 - Math.exp(-dt * 7.5);
      bsgCamCentre = lerp(bsgCamCentre, targetCentre, alpha);
      bsgCamRows = lerp(bsgCamRows, targetRows, alpha);
    }
    bsgLastFrameTs = nowTs;

    const rulerH = (bsgTrack === 'solo' || bsgTrack === 'plucked') ? 22 : 0;
    const rollTop = rulerH;
    const rollH = Math.max(40, h - rulerH);
    const rows = bsgCamRows;
    const top = Math.round(bsgCamCentre) + rows / 2 - 0.5;
    const keyW = Math.round(clamp(w * 0.115, 52, 86));
    const blackW = Math.round(keyW * 0.72);
    const gx0 = keyW + 6, gx1 = w;
    const rowH = rollH / rows;
    const gx = sec => gx0 + ((sec - t0) / span) * (gx1 - gx0);
    const gy = midi => rollTop + (top - midi - 0.5) * rowH;
    const isBlack = midi => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
    const kLo = Math.floor(top - rows - 1), kHi = Math.ceil(top + 1);

    // Active vocal notes right at playhead
    const actF = visF.find(n => n[0] <= bsgTime && bsgTime < n[1]) || null;
    const actM = visM.find(n => n[0] <= bsgTime && bsgTime < n[1]) || null;
    const actH = visH.find(n => n[0] <= bsgTime && bsgTime < n[1]) || null;

    // Background zebra rows & grid
    ctx.save();
    ctx.beginPath(); ctx.rect(gx0, rollTop, gx1 - gx0, rollH); ctx.clip();
    for (let k = kLo; k <= kHi; k++) {
      if (isBlack(k)) {
        ctx.fillStyle = 'rgba(18, 12, 10, 0.52)';
        ctx.fillRect(gx0, gy(k), gx1 - gx0, rowH);
      }
    }
    ctx.strokeStyle = 'rgba(244, 234, 216, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = kLo; k <= kHi; k++) { ctx.moveTo(gx0, gy(k)); ctx.lineTo(gx1, gy(k)); }
    for (let sec = Math.ceil(t0 * 2) / 2; sec < t1; sec += 0.5) {
      ctx.moveTo(gx(sec), rollTop); ctx.lineTo(gx(sec), h);
    }
    ctx.stroke();

    // Key modulation marker at 169.82s (1=F3 -> 1=F#3)
    const modT = bsgStage.tonicChanges?.[1]?.[0];
    if (modT && modT > t0 && modT < t1) {
      const mx = gx(modT);
      ctx.save();
      ctx.strokeStyle = 'rgba(235, 185, 82, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(mx, rollTop); ctx.lineTo(mx, h); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(235, 185, 82, 0.92)';
      ctx.font = `700 10px VoxMono,${canvasSansFont()}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('♯ 1=F♯', mx + 5, rollTop + 5);
      ctx.restore();
    }
    ctx.restore();

    // Top instrument-region ruler bar when focused on solo / plucked
    if (rulerH > 0) {
      const regs = bsgStage.instrumentRegions?.[bsgTrack] || [];
      const regColors = {
        xiao: { bg: 'rgba(66, 181, 168, 0.24)', bd: 'rgba(66, 181, 168, 0.72)', tx: '#8bf0e4' },
        dizi: { bg: 'rgba(122, 212, 137, 0.24)', bd: 'rgba(122, 212, 137, 0.72)', tx: '#b6f5c0' },
        erhu: { bg: 'rgba(222, 122, 152, 0.24)', bd: 'rgba(222, 122, 152, 0.72)', tx: '#ffc0d3' },
        guzheng: { bg: 'rgba(230, 163, 76, 0.24)', bd: 'rgba(230, 163, 76, 0.72)', tx: '#ffe399' },
        pipa: { bg: 'rgba(224, 112, 69, 0.24)', bd: 'rgba(224, 112, 69, 0.72)', tx: '#ffbc9e' },
      };
      ctx.fillStyle = 'rgba(20, 13, 11, 0.78)';
      ctx.fillRect(0, 0, w, rulerH);
      ctx.save();
      ctx.beginPath(); ctx.rect(gx0, 0, gx1 - gx0, rulerH); ctx.clip();
      for (const [rs, re, rid] of regs) {
        if (re <= t0 || rs >= t1) continue;
        const xA = Math.max(gx0, gx(rs));
        const xB = Math.min(gx1, gx(re));
        const sty = regColors[rid] || regColors.guzheng;
        ctx.fillStyle = sty.bg;
        ctx.fillRect(xA + 1, 2, Math.max(2, xB - xA - 2), rulerH - 4);
        ctx.strokeStyle = sty.bd;
        ctx.lineWidth = 1;
        ctx.strokeRect(xA + 1.5, 2.5, Math.max(1, xB - xA - 3), rulerH - 5);
        if (xB - xA >= 36) {
          ctx.fillStyle = sty.tx;
          ctx.font = `700 11px ${canvasSansFont()}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(bsgInstFullLabel(rid), xA + 7, rulerH * 0.5 + 0.5, xB - xA - 10);
        }
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(243, 211, 152, 0.16)';
      ctx.beginPath(); ctx.moveTo(0, rulerH - 0.5); ctx.lineTo(w, rulerH - 0.5); ctx.stroke();
    }

    // Piano keys on left (clipped to rollTop..h)
    ctx.save();
    ctx.beginPath(); ctx.rect(0, rollTop, keyW + 4, rollH); ctx.clip();
    for (let k = kLo; k <= kHi; k++) {
      if (isBlack(k)) continue;
      ctx.fillStyle = 'rgba(244, 234, 216, 0.92)';
      ctx.fillRect(0, gy(k) + 0.5, keyW, rowH - 1);
    }
    for (let k = kLo; k <= kHi; k++) {
      if (!isBlack(k)) continue;
      ctx.fillStyle = '#1c1210';
      ctx.fillRect(0, gy(k) + 1, blackW, Math.max(2, rowH - 2));
    }

    const curTonicPc = ((bsgTonicAt(bsgTime) % 12) + 12) % 12;
    const activeMidis = new Set([actF?.[2], actM?.[2], actH?.[2]].filter(v => v !== undefined));
    const denseKeys = rowH < 15;
    const baseSize = Math.round(clamp(rowH * 0.56, 9, 14));
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    let lastLabeledY = -999;
    for (let k = kHi; k >= kLo; k--) {
      const yMid = gy(k) + rowH / 2;
      if (yMid < rollTop + 4 || yMid > h - 4) continue;
      const pc = ((k % 12) + 12) % 12;
      const isPriority = pc === 0 || pc === curTonicPc || pc === 9 || activeMidis.has(k);
      if (denseKeys) {
        if (!isPriority && Math.abs(yMid - lastLabeledY) < 13) continue;
        if (Math.abs(yMid - lastLabeledY) < 10.5) continue;
      }
      const { text, dots } = bsgKeyText(k, bsgTime);
      const bk = isBlack(k);
      const sz = dots ? Math.round(baseSize * 0.86) : baseSize;
      ctx.font = `700 ${sz}px ${bsgKeyMode === 'hz' ? 'VoxMono,monospace' : canvasSansFont()}`;
      ctx.fillStyle = bk ? 'rgba(244, 234, 216, 0.94)' : '#1c1210';
      const x = bk ? blackW - 4 : keyW - 11;
      const y = yMid + (dots > 0 ? rowH * 0.07 : dots < 0 ? -rowH * 0.07 : 0);
      ctx.fillText(text, x, y, bk ? blackW - 7 : keyW - 14);
      if (dots && rowH >= 13) {
        const dw = ctx.measureText(text.replace(/^♯/, '')).width;
        const r = clamp(rowH * 0.075, 1.2, 2.0);
        for (let i = 0; i < Math.abs(dots); i++) {
          const dy = dots > 0 ? y - sz * 0.48 - r - i * r * 2.1 : y + sz * 0.48 + r + i * r * 2.1;
          ctx.beginPath(); ctx.arc(x - dw / 2, dy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      lastLabeledY = yMid;
    }

    // Live sounding voice dots on right edge of piano keys
    const keyDots = [
      { note: actM, col: '#4cb3dc' },
      { note: actH, col: '#ebb952' },
      { note: actF, col: '#ef5a3c' },
    ];
    for (const kd of keyDots) {
      if (!kd.note) continue;
      const y = gy(kd.note[2]) + rowH / 2;
      const r = clamp(rowH * 0.20, 1.9, 2.9);
      ctx.fillStyle = kd.col;
      ctx.beginPath(); ctx.arc(keyW - 4.2, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Main Roll Notes Clip Region
    ctx.save();
    ctx.beginPath(); ctx.rect(gx0, rollTop, gx1 - gx0, rollH); ctx.clip();

    const drawGhost = (list, fill) => {
      ctx.fillStyle = fill;
      const bh = Math.max(3, rowH - 5);
      for (const n of list) {
        if (n[1] <= t0 || n[0] >= t1) continue;
        ctx.fillRect(gx(n[0]) + 1, gy(n[2]) + (rowH - bh) * 0.5, Math.max(3, gx(n[1]) - gx(n[0]) - 2), bh);
      }
    };

    const drawVoiceLayer = (visList, idleCol, activeCol, ribbonCol, ribbonW, alphaMul = 1) => {
      const padY = clamp(rowH * 0.12, 1.2, 2.5);
      const bh = Math.max(4, rowH - padY * 2);
      const rad = Math.min(5, bh * 0.32);
      for (const n of visList) {
        const active = n[0] <= bsgTime && bsgTime < n[1];
        const x = gx(n[0]) + 1.2, wn = Math.max(5, gx(n[1]) - gx(n[0]) - 2.4);
        ctx.fillStyle = active ? activeCol : idleCol;
        ctx.globalAlpha = (n[1] <= bsgTime ? 0.56 : 0.96) * alphaMul;
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + padY, wn, bh, rad);
        ctx.fill();
        if (active && alphaMul > 0.5) {
          ctx.strokeStyle = 'rgba(255, 248, 232, 0.85)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = alphaMul;
      // Smooth F0 ribbon connecting notes within phrase breaks (<= 0.9s gap)
      let segPts = [];
      const flushRibbon = () => {
        if (segPts.length < 2) { segPts = []; return; }
        const sm = chaikin(segPts, 2);
        ctx.strokeStyle = ribbonCol;
        ctx.lineWidth = ribbonW;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        sm.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
        segPts = [];
      };
      let prevEnd = -999;
      for (const n of visList) {
        if (n[0] - prevEnd > 0.85) flushRibbon();
        const yc = gy(n[2]) + rowH / 2;
        segPts.push([gx(n[0]) + 2.5, yc], [gx(n[1]) - 2.5, yc]);
        prevEnd = n[1];
      }
      flushRibbon();
      ctx.globalAlpha = 1;
    };

    const drawLyricsList = (items) => {
      if (!items.length) return;
      const fSize = Math.round(clamp(rowH * 0.82, 12, 19));
      ctx.font = `700 ${fSize}px "FZQingKeBenYueSongS-R-GB","VoxDisplay","Noto Serif SC",serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      items.sort((a, b) => a.x - b.x);
      let prevX = -999, prevY = -999;
      for (const it of items) {
        let y = it.y;
        if (Math.abs(it.x - prevX) < fSize * 1.15 && Math.abs(y - prevY) < fSize * 1.05) {
          y = Math.min(y, prevY) - fSize * 0.96;
        }
        y = Math.max(rollTop + fSize + 2, y);
        ctx.fillStyle = it.color || '#f4ead8';
        ctx.globalAlpha = it.played ? 0.56 : 1;
        ctx.fillText(it.ch, it.x, y);
        prevX = it.x;
        prevY = y;
      }
      ctx.globalAlpha = 1;
    };

    if (bsgTrack === 'chorus') {
      drawGhost(visPiano, 'rgba(214, 203, 184, 0.07)');
      drawGhost(visPlucked, 'rgba(230, 163, 76, 0.11)');
      drawGhost(visSolo, 'rgba(66, 181, 168, 0.13)');

      drawVoiceLayer(visH, '#ebb952', '#ffe399', '#f6d07a', 1.85, 0.95);
      drawVoiceLayer(visM, '#4cb3dc', '#8be0ff', '#6dd3f5', 2.05, 0.96);
      drawVoiceLayer(visF, '#f4e7d2', '#ef5a3c', '#f26040', 2.45, 1.0);

      // Show lyrics on every active chorus track (female cream, harmony gold, male azure)
      // with smart collision avoidance when harmony sits very close beneath female
      const drawTrackLyrics = (notes, color, checkUpperNotes) => {
        const lyrItems = [];
        for (const n of notes) {
          if (!n[3]) continue;
          const nx = (gx(n[0]) + gx(n[1])) * 0.5;
          const noteTop = gy(n[2]);
          let y = noteTop - 4;
          if (checkUpperNotes) {
            const closeAbove = checkUpperNotes.some(
              un => Math.abs(un[0] - n[0]) < 0.35 && un[2] >= n[2] && (un[2] - n[2]) <= 3
            );
            if (closeAbove) {
              // Place neatly just below this track's note bar to avoid colliding with the upper track's bar/label
              y = Math.min(h - 4, noteTop + rowH + Math.max(12, Math.min(16, rowH * 0.72)));
            }
          }
          lyrItems.push({ ch: n[3], x: nx, y, played: n[1] <= bsgTime, color });
        }
        drawLyricsList(lyrItems);
      };
      drawTrackLyrics(visF, '#f7eee0', null);
      drawTrackLyrics(visH, '#ffe399', visF);
      drawTrackLyrics(visM, '#bfefff', visH.length ? visH : visF);
    } else if (bsgTrack === 'female' || bsgTrack === 'male' || bsgTrack === 'harm') {
      drawGhost(visSolo, 'rgba(66, 181, 168, 0.10)');
      drawGhost(visPlucked, 'rgba(230, 163, 76, 0.08)');
      if (bsgTrack !== 'harm') drawGhost(visH, 'rgba(235, 185, 82, 0.22)');
      if (bsgTrack !== 'male') drawGhost(visM, 'rgba(76, 179, 220, 0.22)');
      if (bsgTrack !== 'female') drawGhost(visF, 'rgba(244, 231, 210, 0.20)');

      const focusCfg = bsgTrack === 'female'
        ? { list: visF, idle: '#f4e7d2', act: '#ef5a3c', rib: '#f26040', lyr: '#f7eee0' }
        : bsgTrack === 'male'
          ? { list: visM, idle: '#4cb3dc', act: '#8be0ff', rib: '#6dd3f5', lyr: '#c8f2ff' }
          : { list: visH, idle: '#ebb952', act: '#ffe399', rib: '#f6d07a', lyr: '#ffe9aa' };
      drawVoiceLayer(focusCfg.list, focusCfg.idle, focusCfg.act, focusCfg.rib, 2.4, 1.0);
      drawLyricsList(
        focusCfg.list.filter(n => n[3]).map(n => ({
          ch: n[3],
          x: (gx(n[0]) + gx(n[1])) * 0.5,
          y: gy(n[2]) - 4,
          played: n[1] <= bsgTime,
          color: focusCfg.lyr,
        }))
      );
    } else if (bsgTrack === 'solo') {
      drawGhost(visF, 'rgba(244, 231, 210, 0.13)');
      drawGhost(visM, 'rgba(76, 179, 220, 0.12)');
      drawGhost(visPlucked, 'rgba(230, 163, 76, 0.11)');
      const sCol = {
        xiao: ['#42b5a8', '#8bf0e4'],
        dizi: ['#7ad489', '#b6f5c0'],
        erhu: ['#de7a98', '#ffc0d3'],
      };
      const padY = clamp(rowH * 0.12, 1.4, 2.5);
      const bh = Math.max(4, rowH - padY * 2);
      const ribPts = [];
      let prevEnd = -999;
      for (const n of visSolo) {
        const rid = bsgRegionAt('solo', (n[0] + n[1]) * 0.5) || 'erhu';
        const [idle, act] = sCol[rid] || sCol.erhu;
        const active = n[0] <= bsgTime && bsgTime < n[1];
        const x = gx(n[0]) + 1.2, wn = Math.max(5, gx(n[1]) - gx(n[0]) - 2.4);
        ctx.fillStyle = active ? act : idle;
        ctx.globalAlpha = n[1] <= bsgTime ? 0.50 : 0.94;
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + padY, wn, bh, Math.min(5, bh * 0.32));
        ctx.fill();
        if (n[0] - prevEnd > 0.75 && ribPts.length > 1) {
          const sm = chaikin(ribPts, 2);
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = '#d9f7f2';
          ctx.lineWidth = 1.9;
          ctx.beginPath();
          sm.forEach(([rx, ry], i) => (i ? ctx.lineTo(rx, ry) : ctx.moveTo(rx, ry)));
          ctx.stroke();
          ribPts.length = 0;
        }
        const yc = gy(n[2]) + rowH * 0.5;
        ribPts.push([gx(n[0]) + 2.5, yc], [gx(n[1]) - 2.5, yc]);
        prevEnd = n[1];
      }
      if (ribPts.length > 1) {
        const sm = chaikin(ribPts, 2);
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = '#d9f7f2';
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        sm.forEach(([rx, ry], i) => (i ? ctx.lineTo(rx, ry) : ctx.moveTo(rx, ry)));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (bsgTrack === 'plucked') {
      drawGhost(visF, 'rgba(244, 231, 210, 0.13)');
      drawGhost(visSolo, 'rgba(66, 181, 168, 0.12)');
      const padY = clamp(rowH * 0.14, 1.4, 2.6);
      const bh = Math.max(4, rowH - padY * 2);
      for (const n of visPlucked) {
        const rid = bsgRegionAt('plucked', (n[0] + n[1]) * 0.5) || 'guzheng';
        const isTrem = n[3] === 1;
        const active = n[0] <= bsgTime && bsgTime < n[1];
        const x = gx(n[0]) + 1.2, wn = Math.max(5, gx(n[1]) - gx(n[0]) - 2.4);
        const y = gy(n[2]) + padY;
        const fill = rid === 'pipa'
          ? (active ? '#ffc2a3' : '#e07045')
          : (active ? '#fff0bd' : '#e6a34c');
        if (isTrem) {
          ctx.save();
          ctx.globalAlpha = n[1] <= bsgTime ? 0.42 : 0.92;
          ctx.fillStyle = 'rgba(255, 227, 153, 0.30)';
          ctx.beginPath();
          ctx.roundRect(x - 2, y - 2, wn + 4, bh + 4, Math.min(6, (bh + 4) * 0.36));
          ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = fill;
        ctx.globalAlpha = n[1] <= bsgTime ? 0.50 : 0.96;
        ctx.beginPath();
        ctx.roundRect(x, y, wn, bh, Math.min(4.5, bh * 0.28));
        ctx.fill();
        if (isTrem) {
          // Crisp golden tremolo ripple waveform inside 轮指 / 摇指 note bar
          ctx.save();
          ctx.strokeStyle = active ? '#1c1210' : '#fff4cf';
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = n[1] <= bsgTime ? 0.55 : 0.95;
          const yc = y + bh * 0.5;
          const amp = Math.min(2.6, bh * 0.24);
          ctx.beginPath();
          const step = 4.5;
          for (let rx = x + 3; rx <= x + wn - 3; rx += step) {
            const phase = ((rx - x) / step) * Math.PI;
            const py = yc + Math.sin(phase) * amp;
            if (rx === x + 3) ctx.moveTo(rx, py);
            else ctx.lineTo(rx, py);
          }
          ctx.stroke();
          ctx.strokeStyle = '#ffe399';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.roundRect(x, y, wn, bh, Math.min(4.5, bh * 0.28));
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    } else {
      // piano focus: right hand (>= C4/60) warm cream, left hand (< 60) slate-indigo
      drawGhost(visF, 'rgba(239, 90, 60, 0.14)');
      drawGhost(visM, 'rgba(76, 179, 220, 0.14)');
      const padY = clamp(rowH * 0.14, 1.0, 2.2);
      const bh = Math.max(3.5, rowH - padY * 2);
      for (const n of visPiano) {
        const active = n[0] <= bsgTime && bsgTime < n[1];
        const rh = n[2] >= 60;
        ctx.fillStyle = rh ? (active ? '#fff3dc' : '#d6cbb8') : (active ? '#c4d2eb' : '#8a95ad');
        ctx.globalAlpha = n[1] <= bsgTime ? 0.44 : 0.90;
        const x = gx(n[0]) + 1, wn = Math.max(4, gx(n[1]) - gx(n[0]) - 2);
        ctx.beginPath();
        ctx.roundRect(x, gy(n[2]) + padY, wn, bh, Math.min(3.5, bh * 0.28));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Playhead needle
    const px = gx(bsgTime);
    ctx.strokeStyle = bsgTrack === 'male'
      ? 'rgba(109, 211, 245, 0.90)'
      : bsgTrack === 'harm'
        ? 'rgba(255, 227, 153, 0.92)'
        : bsgTrack === 'solo'
          ? 'rgba(139, 240, 228, 0.90)'
          : bsgTrack === 'plucked'
            ? 'rgba(255, 227, 153, 0.92)'
            : 'rgba(239, 90, 60, 0.88)';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(px, rollTop); ctx.lineTo(px, h); ctx.stroke();

    // Vertical chord resonance filament when >= 2 voices sing simultaneously in chorus mode
    if (bsgTrack === 'chorus') {
      const sounding = [];
      if (actF) sounding.push({ y: gy(actF[2]) + rowH * 0.5, col: '#ef5a3c' });
      if (actH) sounding.push({ y: gy(actH[2]) + rowH * 0.5, col: '#ebb952' });
      if (actM) sounding.push({ y: gy(actM[2]) + rowH * 0.5, col: '#4cb3dc' });
      if (sounding.length >= 2) {
        sounding.sort((a, b) => a.y - b.y);
        const yTop = sounding[0].y, yBot = sounding[sounding.length - 1].y;
        const grad = ctx.createLinearGradient(px, yTop, px, yBot);
        sounding.forEach((pt, idx) => grad.addColorStop(idx / Math.max(1, sounding.length - 1), pt.col));
        ctx.save();
        ctx.strokeStyle = grad;
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 8.5;
        ctx.beginPath(); ctx.moveTo(px, yTop); ctx.lineTo(px, yBot); ctx.stroke();
        ctx.globalAlpha = 0.96;
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(px, yTop); ctx.lineTo(px, yBot); ctx.stroke();
        for (const pt of sounding) {
          ctx.fillStyle = '#fff9ee';
          ctx.strokeStyle = pt.col;
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.arc(px, pt.y, 4.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();

    // Dirty-checked DOM helpers (zero redundant layout/reparse work during 60-144 Hz playback)
    const setTxt = (key, el, val) => {
      if (!el || bsgLastDom[key] === val) return;
      bsgLastDom[key] = val;
      el.textContent = val;
    };

    // Update left vocal-tract voice HUD chips
    const hudMap = [
      { key: 'vf', vid: 'female', el: dom.vFemale, on: Boolean(actF) },
      { key: 'vh', vid: 'harm', el: dom.vHarm, on: Boolean(actH) },
      { key: 'vm', vid: 'male', el: dom.vMale, on: Boolean(actM) },
    ];
    for (const hm of hudMap) {
      if (!hm.el) continue;
      const sig = `${hm.on ? 1 : 0}|${bsgTrack === hm.vid ? 1 : 0}`;
      if (bsgLastDom[hm.key] !== sig) {
        bsgLastDom[hm.key] = sig;
        hm.el.classList.toggle('is-singing', hm.on);
        hm.el.setAttribute('aria-pressed', String(bsgTrack === hm.vid));
      }
    }

    // Update dynamic sub-instrument badges on topbar (full instrument name at current time)
    const curSoloId = bsgRegionAt('solo', bsgTime) || 'erhu';
    const curPluckedId = bsgRegionAt('plucked', bsgTime) || 'guzheng';
    setTxt('soloSub', dom.soloSub, bsgInstFullLabel(curSoloId));
    setTxt('pluckedSub', dom.pluckedSub, bsgInstFullLabel(curPluckedId));

    const buildActiveInterludeLine = () => {
      const names = [];
      const hasNoteNear = (list) => list.some(n => bsgTime >= n[0] - 0.6 && bsgTime <= n[1] + 0.6);
      if (hasNoteNear(visPlucked)) names.push(bsgInstFullLabel(curPluckedId));
      if (hasNoteNear(visSolo)) names.push(bsgInstFullLabel(curSoloId));
      if (hasNoteNear(visPiano)) names.push(t('hero.act4.instPiano', null, '钢琴'));
      const suffix = t('hero.act4.texInst', null, '器乐间奏');
      if (!names.length) return suffix;
      return `${names.join(' · ')} · ${suffix}`;
    };

    // Update live lyric bar + IPA + phrase highlight (dirty-checked so innerHTML/DOM only mutates on syllable changes)
    const chEl = dom.chEl;
    const ipaEl = dom.ipaEl;
    const phEl = dom.phEl;
    const phrasesList = bsgStage.phrases || [];
    const curPhrase =
      phrasesList.find(p => bsgTime >= p[0] && bsgTime < p[1]) ||
      phrasesList.find(p => bsgTime >= p[0] - 0.25 && bsgTime <= p[1] + 0.35) ||
      null;

    if (bsgTrack === 'solo' || bsgTrack === 'plucked' || bsgTrack === 'piano') {
      const instList = bsgTrack === 'solo' ? visSolo : bsgTrack === 'plucked' ? visPlucked : visPiano;
      const instNote = instList.find(n => n[0] <= bsgTime && bsgTime < n[1]);
      const interShort = t('hero.act4.interludeShort', null, '器乐间奏');
      if (bsgTrack === 'solo') {
        const rid = bsgRegionAt('solo', bsgTime) || 'erhu';
        setTxt('ch', chEl, bsgInstShortLabel(rid) || '胡');
        setTxt('ipa', ipaEl, instNote ? bsgKeyText(instNote[2], bsgTime).text : '♪');
        const full = bsgInstFullLabel(rid);
        setTxt('ph', phEl, curPhrase ? `${full} · ${curPhrase[2]}` : `${full} · ${interShort}`);
      } else if (bsgTrack === 'plucked') {
        const rid = bsgRegionAt('plucked', bsgTime) || 'guzheng';
        setTxt('ch', chEl, bsgInstShortLabel(rid) || '筝');
        const tremMark = instNote?.[3] === 1 ? ' ≈' : '';
        setTxt('ipa', ipaEl, instNote ? (bsgKeyText(instNote[2], bsgTime).text + tremMark) : '♪');
        const full = bsgInstFullLabel(rid);
        const tremTag = instNote?.[3] === 1 ? ` · ${t('hero.act4.tremTag', null, '轮指 / 摇指')}` : '';
        setTxt('ph', phEl, curPhrase ? `${full}${tremTag} · ${curPhrase[2]}` : `${full}${tremTag} · ${interShort}`);
      } else {
        setTxt('ch', chEl, t('hero.act4.instBadgePiano', null, '琴'));
        setTxt('ipa', ipaEl, instNote ? bsgKeyText(instNote[2], bsgTime).text : '♪');
        const tag = t('hero.act4.instPiano', null, '钢琴');
        setTxt('ph', phEl, curPhrase ? `${tag} · ${curPhrase[2]}` : `${tag} · ${interShort}`);
      }
    } else {
      let leadSrc = fNotes, leadNote = actF;
      if (bsgTrack === 'male') { leadSrc = mNotes; leadNote = actM; }
      else if (bsgTrack === 'harm') { leadSrc = hNotes; leadNote = actH; }
      else if (!leadNote) {
        if (actM) { leadSrc = mNotes; leadNote = actM; }
        else if (actH) { leadSrc = hNotes; leadNote = actH; }
      }
      if (leadNote) {
        const dChar = resolveBsgNoteChar(leadSrc, leadNote);
        if (dChar) setTxt('ch', chEl, dChar);
        setTxt('ipa', ipaEl, leadNote[5] ? `[${leadNote[5]}]` : '');
        if (phEl && curPhrase) {
          let occ = 0;
          if (dChar) {
            const pStart = curPhrase[0] - 0.1;
            const nIdx = leadSrc.indexOf(leadNote);
            for (let i = 0; i < nIdx; i++) {
              if (leadSrc[i][0] >= pStart && leadSrc[i][3] === dChar) occ++;
            }
          }
          const phKey = `H|${curPhrase[2]}|${dChar || ''}|${occ}`;
          if (bsgLastDom.ph !== phKey) {
            bsgLastDom.ph = phKey;
            setHighlightedPhrase(phEl, curPhrase[2], dChar, occ);
          }
        } else if (phEl) {
          setTxt('ph', phEl, buildActiveInterludeLine());
        }
      } else {
        setTxt('ch', chEl, '♪');
        setTxt('ipa', ipaEl, t('hero.act4.interludeShort', null, '间奏'));
        setTxt('ph', phEl, curPhrase ? curPhrase[2] : buildActiveInterludeLine());
      }
    }

    // Update Chorus Ensemble Pill
    const ensEl = dom.ensEl;
    const activeCnt = (actF ? 1 : 0) + (actM ? 1 : 0) + (actH ? 1 : 0);
    const tex = activeCnt >= 3 ? 'trio' : activeCnt === 2 ? 'duet' : actF ? 'female' : actM ? 'male' : actH ? 'duet' : 'inst';
    const ensSig = `${tex}|${actF ? 1 : 0}${actH ? 1 : 0}${actM ? 1 : 0}`;
    if (ensEl && bsgLastDom.ens !== ensSig) {
      bsgLastDom.ens = ensSig;
      ensEl.dataset.texture = tex;
      dom.ensVpF?.classList.toggle('is-on', Boolean(actF));
      dom.ensVpH?.classList.toggle('is-on', Boolean(actH));
      dom.ensVpM?.classList.toggle('is-on', Boolean(actM));
    }
    const texKey = tex === 'trio'
      ? ['hero.act4.texTrio', '三部合唱']
      : tex === 'duet'
        ? ['hero.act4.texDuet', '男女重唱']
        : tex === 'female'
          ? ['hero.act4.texFemale', '女声独唱']
          : tex === 'male'
            ? ['hero.act4.texMale', '男声独唱']
            : ['hero.act4.texInst', '器乐间奏'];
    setTxt('texLbl', dom.texLbl, t(texKey[0], null, texKey[1]));
    setTxt('vpF', dom.vpF, actF ? bsgKeyText(actF[2], bsgTime).text : '—');
    setTxt('vpH', dom.vpH, actH ? bsgKeyText(actH[2], bsgTime).text : '—');
    setTxt('vpM', dom.vpM, actM ? bsgKeyText(actM[2], bsgTime).text : '—');

    // Bottom 58px Overview Timeline (Cached Static Layers + 2 GPU Blits + Playhead)
    const st0 = bsgStage.songStart ?? 0, st1 = bsgStage.songEnd ?? 213.44;
    const fmt = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    setTxt('curLbl', dom.curLbl, fmt(bsgTime));
    setTxt('endLbl', dom.endLbl, fmt(st1));
    const secRounded = Math.round(bsgTime);
    if (ovCanvas && bsgLastDom.ariaNow !== secRounded) {
      bsgLastDom.ariaNow = secRounded;
      ovCanvas.setAttribute('aria-valuenow', String(secRounded));
    }

    const ov = setupCanvasFast(ovCanvas);
    if (ov) {
      const { ctx: octx, w: ow, h: oh, dpr } = ov;
      const ox = sec => 6 + ((sec - st0) / Math.max(1, st1 - st0)) * (ow - 12);
      const pxNow = ox(bsgTime);

      const cache = ensureBsgOvCache(ow, oh, dpr, st0, st1, modT);
      octx.drawImage(cache.unplayed, 0, 0, ow, oh);
      if (pxNow > 0) {
        octx.save();
        octx.beginPath(); octx.rect(0, 0, pxNow, oh); octx.clip();
        octx.drawImage(cache.played, 0, 0, ow, oh);
        octx.restore();
      }

      // Draggable viewport box
      const wx = clamp(ox(t0), 2, ow - 10);
      const wr = clamp(ox(t1), wx + 8, ow - 2);
      octx.fillStyle = bsgSeeking ? 'rgba(235, 185, 82, 0.28)' : 'rgba(235, 185, 82, 0.16)';
      octx.strokeStyle = bsgSeeking ? '#ffe399' : 'rgba(239, 90, 60, 0.94)';
      octx.lineWidth = bsgSeeking ? 1.8 : 1.3;
      octx.beginPath(); octx.roundRect(wx, 1.5, wr - wx, oh - 5.5, 4); octx.fill(); octx.stroke();

      // Playhead needle & thumb
      octx.strokeStyle = '#f4ead8';
      octx.lineWidth = 1.5;
      octx.beginPath(); octx.moveTo(pxNow, 2); octx.lineTo(pxNow, oh - 4); octx.stroke();
      octx.fillStyle = '#f4ead8';
      octx.strokeStyle = '#ef5a3c';
      octx.lineWidth = 2;
      octx.beginPath(); octx.arc(pxNow, oh - 4, bsgSeeking ? 4.5 : 3.6, 0, Math.PI * 2); octx.fill(); octx.stroke();
    }
  }

  function tickBsg() {
    if (!bsgPlaying || !bsgStage) return;
    if (!bsgSeeking && !bsgAudio.paused && Number.isFinite(bsgAudio.currentTime)) {
      const curT = bsgAudio.currentTime;
      bsgTime = clamp(curT, bsgStage.songStart ?? 0, bsgStage.songEnd ?? 213.44);
      // Lockstep drift & buffer-stall guard between vocal (master) and BGM (follower)
      if (bsgAudio.readyState < 3 && !bsgBgmAudio.paused) {
        bsgBgmAudio.pause();
      } else if (bsgAudio.readyState >= 3 && bsgBgmAudio.paused && !bsgAudio.ended && bsgBgmAudio.readyState >= 2) {
        try { bsgBgmAudio.currentTime = curT; } catch { /* noop */ }
        bsgBgmAudio.playbackRate = 1.0;
        bsgBgmAudio.play().catch(() => {});
      } else if (!bsgBgmAudio.paused && bsgBgmAudio.readyState >= 2 && Number.isFinite(bsgBgmAudio.currentTime)) {
        const drift = bsgBgmAudio.currentTime - curT;
        if (Math.abs(drift) > 0.08) {
          try { bsgBgmAudio.currentTime = curT; } catch { /* noop */ }
          bsgBgmAudio.playbackRate = 1.0;
        } else if (Math.abs(drift) > 0.015) {
          bsgBgmAudio.playbackRate = drift > 0 ? 0.985 : 1.015;
        } else if (bsgBgmAudio.playbackRate !== 1.0) {
          bsgBgmAudio.playbackRate = 1.0;
        }
      }
    }
    drawBsgStage();
    if (currentStoryAct === 4 || window.innerWidth <= 1080) renderHeroHeadForAct(4);
    bsgRaf = requestAnimationFrame(tickBsg);
  }

  function waitAudioReady(el) {
    if (el.readyState >= 2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const onOk = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('audio load failed')); };
      const cleanup = () => {
        el.removeEventListener('canplay', onOk);
        el.removeEventListener('loadeddata', onOk);
        el.removeEventListener('error', onErr);
      };
      el.addEventListener('canplay', onOk, { once: true });
      el.addEventListener('loadeddata', onOk, { once: true });
      el.addEventListener('error', onErr, { once: true });
    });
  }

  function toggleBsgPlay() {
    if (!bsgStage) return;
    if (bsgPlaying) { stopBsgPlayback(); return; }
    stopAllAudio('act4-bsg');
    bsgPlaying = true;
    const token = ++bsgPlayToken;
    const btn = document.querySelector('#bsg-play-btn');
    if (btn) { btn.setAttribute('aria-pressed', 'true'); btn.textContent = t('hero.act4.pause', null, '❚❚ 暂停合唱'); }

    ensureBsgAudioGraph();
    if (bsgAudioCtx && bsgAudioCtx.state === 'suspended') {
      bsgAudioCtx.resume().catch(() => {});
    }
    applyBsgMixerGains(true);

    const vocRel = bsgStage.audioVocal || 'media/examples/bishangguan-vocal.mp3';
    const bgmRel = bsgStage.audioBgm || 'media/examples/bishangguan-bgm.mp3';
    const vocTarget = withVer(vocRel);
    const bgmTarget = withVer(bgmRel);
    const needVoc = !bsgAudio.src || !bsgAudio.src.includes(vocRel);
    const needBgm = !bsgBgmAudio.src || !bsgBgmAudio.src.includes(bgmRel);
    if (needVoc) { bsgAudio.src = vocTarget; bsgAudio.load(); }
    if (needBgm) { bsgBgmAudio.src = bgmTarget; bsgBgmAudio.load(); }

    Promise.all([waitAudioReady(bsgAudio), waitAudioReady(bsgBgmAudio)]).then(() => {
      if (!bsgPlaying || token !== bsgPlayToken) return;
      const maxT = Number.isFinite(bsgAudio.duration) && bsgAudio.duration > 1
        ? bsgAudio.duration - 0.1
        : (bsgStage.songEnd ?? 213.44);
      const tSeek = clamp(bsgTime, 0, maxT);
      try { bsgAudio.currentTime = tSeek; } catch { /* noop */ }
      try { bsgBgmAudio.currentTime = tSeek; } catch { /* noop */ }
      bsgBgmAudio.playbackRate = 1.0;
      return Promise.all([bsgAudio.play(), bsgBgmAudio.play()]);
    }).then(() => {
      if (!bsgPlaying || token !== bsgPlayToken) return;
      bsgRaf = requestAnimationFrame(tickBsg);
    }).catch(stopBsgPlayback);
  }

  /* ---- Scroll Choreography Loop + Global Parallax ---- */
  let scrollRaf = 0;
  function updateStoryScroll() {
    scrollRaf = 0;
    const vh = window.innerHeight || 1;
    const docH = Math.max(1, document.documentElement.scrollHeight - vh);
    const sy = window.scrollY;
    if (readProgressEl) readProgressEl.style.width = `${clamp((sy / docH) * 100, 0, 100).toFixed(2)}%`;

    // Scroll-linked subtle vertical parallax on all bleeding editorial heads
    for (const el of parallaxHeads) {
      const r = el.getBoundingClientRect();
      if (r.bottom < -120 || r.top > vh + 120) continue;
      const sp = clamp((vh - r.top) / Math.max(1, vh + r.height), 0, 1);
      el.style.setProperty('--scroll-p', sp.toFixed(3));
    }

    const isNarrow = window.innerWidth <= 1080;
    if (isNarrow) {
      let tone = 'vermilion';
      const toneMap = [
        ['#story-act-1', 'vermilion'],
        ['#story-act-2', 'light'],
        ['#story-act-3', 'dark'],
        ['#story-act-4', 'dark'],
        ['#explore-live', 'light'],
        ['#lab', 'dark'],
        ['#voice', 'dark'],
        ['#engine', 'dark'],
        ['#access', 'vermilion'],
      ];
      for (const [sel, t] of toneMap) {
        const el = document.querySelector(sel);
        if (el) { const r = el.getBoundingClientRect(); if (r.top <= 90 && r.bottom >= 90) tone = t; }
      }
      if (headerEl) headerEl.dataset.tone = tone;
      return;
    }

    if (!storyTrack || !headWrap) return;
    const rect = storyTrack.getBoundingClientRect();
    const runway = Math.max(1, storyTrack.offsetHeight - vh);
    const p = clamp(-rect.top / runway, 0, 1);

    const t12 = smoothstep(0.17, 0.27, p);
    const t23 = smoothstep(0.42, 0.52, p);
    const t34 = smoothstep(0.68, 0.78, p);
    if (bgVerm) bgVerm.style.opacity = String((1 - t12).toFixed(3));
    if (bgBone) bgBone.style.opacity = String((t12 * (1 - t23)).toFixed(3));
    if (bgIndigo) bgIndigo.style.opacity = String((t23 * (1 - t34)).toFixed(3));
    if (bgDunhuang) bgDunhuang.style.opacity = String(t34.toFixed(3));

    const txVw = lerp(lerp(22, -23, t12), -23.5, t23);
    const tyVh = lerp(lerp(2, 1, t12), 2, t23);
    const sc = lerp(lerp(1.06, 0.94, t12), 0.98, t23);
    let flipX = lerp(-1, 1, t12);
    if (Math.abs(flipX) < 0.06) flipX = flipX < 0 ? -0.06 : 0.06;
    headWrap.style.transform = `translate(calc(-50% + ${txVw.toFixed(2)}vw), calc(-50% + ${tyVh.toFixed(2)}vh)) scale(${(sc * flipX).toFixed(3)}, ${sc.toFixed(3)})`;
    headWrap.style.opacity = '1';

    const op1 = 1 - smoothstep(0.15, 0.24, p);
    const op2 = smoothstep(0.20, 0.29, p) * (1 - smoothstep(0.41, 0.49, p));
    const op3 = smoothstep(0.45, 0.54, p) * (1 - smoothstep(0.67, 0.75, p));
    const op4 = smoothstep(0.71, 0.80, p);
    const setActStyle = (el, op, dy) => {
      if (!el) return;
      el.style.opacity = op.toFixed(3);
      el.style.transform = `translateY(${dy.toFixed(1)}px)`;
      el.classList.toggle('is-interactive', op > 0.45);
      el.style.visibility = op < 0.02 ? 'hidden' : 'visible';
    };
    setActStyle(act1El, op1, -36 * (1 - op1));
    setActStyle(act2El, op2, (1 - op2) * (p < 0.35 ? 36 : -36));
    setActStyle(act3El, op3, (1 - op3) * (p < 0.60 ? 36 : -36));
    setActStyle(act4El, op4, (1 - op4) * 40);

    const nextAct = p < 0.22 ? 1 : p < 0.47 ? 2 : p < 0.73 ? 3 : 4;
    if (nextAct !== currentStoryAct) {
      currentStoryAct = nextAct;
      bsgLastHeadKey = '';
      renderHeroHeadForAct(currentStoryAct);
      if (currentStoryAct === 3) drawPipaStage();
      if (currentStoryAct === 4) drawBsgStage();
    }
    dockBtns.forEach((b, i) => b.classList.toggle('is-active', i + 1 === nextAct));

    // Adaptive floating header tone across all 9 full-bleed poster chapters
    let tone = 'light';
    if (rect.bottom > 80) {
      tone = p < 0.22 ? 'vermilion' : p < 0.47 ? 'light' : 'dark';
    } else {
      for (const sel of ['#lab', '#voice', '#engine']) {
        const el = document.querySelector(sel);
        if (el) { const r = el.getBoundingClientRect(); if (r.top <= 90 && r.bottom >= 90) tone = 'dark'; }
      }
      const acc = document.querySelector('#access');
      if (acc) { const r = acc.getBoundingClientRect(); if (r.top <= 90 && r.bottom >= 90) tone = 'vermilion'; }
    }
    if (headerEl) headerEl.dataset.tone = tone;

    // Right 9-chapter rail highlight
    let activeRail = nextAct === 1 ? 'act1' : nextAct === 2 ? 'act2' : nextAct === 3 ? 'act3' : 'act4';
    if (rect.bottom <= vh * 0.45) {
      for (const id of ['#explore-live', '#lab', '#voice', '#engine', '#access']) {
        const el = document.querySelector(id);
        if (el && el.getBoundingClientRect().top <= vh * 0.45) activeRail = id;
      }
    }
    railDots.forEach(d => d.classList.toggle('is-active', d.dataset.jump === activeRail));
  }

  function queueScroll() { if (!scrollRaf) scrollRaf = requestAnimationFrame(updateStoryScroll); }
  window.addEventListener('scroll', queueScroll, { passive: true });
  window.addEventListener('resize', () => {
    queueScroll();
    renderHeroHeadForAct(currentStoryAct);
    if (window.innerWidth <= 1080) {
      renderHeroHeadForAct(1);
      renderHeroHeadForAct(2);
      renderHeroHeadForAct(3);
      renderHeroHeadForAct(4);
    }
    drawPipaStage();
    drawBsgStage();
  });

  function jumpToTarget(target) {
    if (target === 'act1' || target === 'act2' || target === 'act3' || target === 'act4') {
      const runway = Math.max(1, storyTrack.offsetHeight - window.innerHeight);
      const frac = target === 'act1' ? 0 : target === 'act2' ? 0.35 : target === 'act3' ? 0.60 : 0.90;
      window.scrollTo({ top: storyTrack.offsetTop + runway * frac, behavior: 'smooth' });
      return;
    }
    const el = document.querySelector(target);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }
  document.querySelectorAll('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => jumpToTarget(btn.dataset.jump));
  });

  // Act I Cardinal Legend Interactions
  function refreshAct1Status() {
    const hint = document.querySelector('#act1-hint');
    const freq = document.querySelector('#act1-freq');
    if (act1Cardinal === 'all') {
      if (freq) freq.textContent = act1Interacted
        ? t('hero.act1.freqAll', null, '三元音叠合')
        : t('hero.act1.freqIdle', null, '点击听真人原声');
      if (hint) hint.textContent = act1Interacted
        ? t('hero.act1.hintAll', null, '钴蓝 [i] 前高、墨黑 [a] 低开、朱砂 [u] 后高圆唇，构成人类元音空间三角顶点。')
        : t('hero.act1.hintIdle', null, '点击上方 [i] / [a] / [u] 试听真人发音，向下滑动查看动态声道与演唱演示。');
    } else if (pipaStage?.poses?.[act1Cardinal]) {
      const p = pipaStage.poses[act1Cardinal];
      const vName = t('hero.act1.vowelName.' + act1Cardinal, null, p.name);
      if (freq) freq.textContent = `F1 ${Math.round(p.f1)} · F2 ${Math.round(p.f2)} Hz`;
      if (hint) hint.textContent = t('hero.act1.hintPlaying', { ipa: p.ipa, name: vName }, `正在试听真人原录 ${p.ipa}（${vName}元音），舌位已由 VocalTractLab / Vox2Tract 实算对齐。`);
    }
  }

  document.querySelectorAll('[data-cardinal]').forEach(btn => {
    btn.addEventListener('click', () => {
      act1Cardinal = btn.dataset.cardinal;
      act1Interacted = true;
      document.querySelectorAll('[data-cardinal]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderHeroHeadForAct(1);
      refreshAct1Status();
      if (act1Cardinal === 'all') {
        stopAllAudio(null);
      } else if (pipaStage?.poses?.[act1Cardinal]) {
        const p = pipaStage.poses[act1Cardinal];
        stopAllAudio('act1');
        act1Audio.src = withVer(p.audio);
        act1Audio.currentTime = 0;
        act1Audio.play().catch(() => {});
      }
    });
  });

  // Act II Dual-Overlay Interactions
  function refreshDualStaticText() {
    const lbl = document.querySelector('#dual-active-lbl');
    if (lbl) lbl.textContent = dualActiveKey === 'suan'
      ? t('example.act2.activeSuan', null, '算 [swan⁵¹]')
      : t('example.act2.activeSwan', null, 'swan [swɒn]');
    const ovBtn = document.querySelector('#dual-toggle-ov');
    if (ovBtn) ovBtn.textContent = dualOverlayOn
      ? t('hero.act2.overlayOn', null, '双轨叠影：开')
      : t('hero.act2.overlayOff', null, '双轨叠影：关');
  }

  function playDual(key) {
    if (!expAtlas?.[key]) return;
    dualActiveKey = key;
    document.querySelector('#dual-play-suan')?.setAttribute('aria-pressed', String(key === 'suan'));
    document.querySelector('#dual-play-swan')?.setAttribute('aria-pressed', String(key === 'swan'));
    refreshDualStaticText();
    stopAllAudio('act2');
    stopDualAudio();
    const rec = expAtlas[key];
    dualAudio.src = withVer(rec.audio);
    dualAudio.currentTime = 0;
    const scrub = document.querySelector('#dual-scrubber');
    const pct = document.querySelector('#dual-pct');
    const tick = () => {
      if (dualAudio.paused) return;
      const dur = Math.max(0.05, rec.end - rec.start);
      dualFrac = clamp((dualAudio.currentTime - rec.start) / dur, 0, 1);
      if (scrub) scrub.value = String(Math.round(dualFrac * 100));
      if (pct) pct.textContent = `${Math.round(dualFrac * 100)}%`;
      if (currentStoryAct === 2 || window.innerWidth <= 1080) renderHeroHeadForAct(2);
      if (!dualAudio.ended) dualRaf = requestAnimationFrame(tick);
    };
    dualAudio.play().then(() => { dualRaf = requestAnimationFrame(tick); }).catch(() => {});
  }
  document.querySelector('#dual-play-suan')?.addEventListener('click', () => playDual('suan'));
  document.querySelector('#dual-play-swan')?.addEventListener('click', () => playDual('swan'));
  document.querySelector('#dual-toggle-ov')?.addEventListener('click', (e) => {
    dualOverlayOn = !dualOverlayOn;
    e.currentTarget.setAttribute('aria-pressed', String(dualOverlayOn));
    e.currentTarget.textContent = dualOverlayOn
      ? t('hero.act2.overlayOn', null, '双轨叠影：开')
      : t('hero.act2.overlayOff', null, '双轨叠影：关');
    if (currentStoryAct === 2 || window.innerWidth <= 1080) renderHeroHeadForAct(2);
  });
  document.querySelector('#dual-scrubber')?.addEventListener('input', (e) => {
    stopDualAudio();
    dualFrac = Number(e.target.value) / 100;
    const pct = document.querySelector('#dual-pct');
    if (pct) pct.textContent = `${Math.round(dualFrac * 100)}%`;
    document.querySelectorAll('[data-dual-moment]').forEach(b => b.setAttribute('aria-pressed', 'false'));
    if (currentStoryAct === 2 || window.innerWidth <= 1080) renderHeroHeadForAct(2);
  });
  document.querySelectorAll('[data-dual-moment]').forEach(btn => {
    btn.addEventListener('click', () => {
      stopDualAudio();
      dualFrac = Number(btn.dataset.dualMoment) / 100;
      const scrub = document.querySelector('#dual-scrubber');
      const pct = document.querySelector('#dual-pct');
      if (scrub) scrub.value = btn.dataset.dualMoment;
      if (pct) pct.textContent = `${btn.dataset.dualMoment}%`;
      document.querySelectorAll('[data-dual-moment]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      if (currentStoryAct === 2 || window.innerWidth <= 1080) renderHeroHeadForAct(2);
    });
  });

  // Act III Pipa Stage Interactions (Piano Roll Drag + Track Switch + Whole-Song Overview Scrub)
  document.querySelector('#pipa-play-btn')?.addEventListener('click', togglePipaPlay);
  document.querySelectorAll('[data-pipa-track]').forEach(btn => {
    btn.addEventListener('click', () => {
      pipaTrack = btn.dataset.pipaTrack || 'vocal';
      document.querySelectorAll('[data-pipa-track]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      drawPipaStage();
    });
  });
  document.querySelectorAll('[data-pipa-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      pipaKeyMode = btn.dataset.pipaKey;
      document.querySelectorAll('[data-pipa-key]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      drawPipaStage();
    });
  });

  function seekPipaTo(sec, commitAudio = true) {
    if (!pipaStage) return;
    pipaTime = clamp(sec, pipaStage.songStart, pipaStage.songEnd - 0.1);
    if (commitAudio && pipaAudio.readyState >= 1) {
      try {
        const maxT = Number.isFinite(pipaAudio.duration) && pipaAudio.duration > 1 ? pipaAudio.duration - 0.1 : pipaStage.songEnd;
        pipaAudio.currentTime = clamp(pipaTime, 0, maxT);
      } catch { /* noop */ }
    }
    drawPipaStage();
    if (currentStoryAct === 3 || window.innerWidth <= 1080) renderHeroHeadForAct(3);
  }

  (() => {
    const rc = document.querySelector('#pipa-roll-canvas');
    if (rc) {
      let dragging = false, startX = 0, startT = 0;
      rc.addEventListener('pointerdown', e => {
        if (!pipaStage) return;
        dragging = true; pipaSeeking = true; startX = e.clientX; startT = pipaTime;
        rc.setPointerCapture?.(e.pointerId);
      });
      rc.addEventListener('pointermove', e => {
        if (!dragging || !pipaStage) return;
        const dx = e.clientX - startX;
        const span = rc.clientWidth < 520 ? 3.8 : 6.2;
        seekPipaTo(startT - (dx / Math.max(1, rc.clientWidth)) * span, false);
      });
      const finishRoll = () => {
        if (!dragging) return;
        dragging = false; pipaSeeking = false;
        seekPipaTo(pipaTime, true);
      };
      rc.addEventListener('pointerup', finishRoll);
      rc.addEventListener('pointercancel', finishRoll);
    }

    const ov = document.querySelector('#pipa-overview-canvas');
    if (ov) {
      let draggingOv = false;
      const seekFromOv = (e, commit) => {
        if (!pipaStage) return;
        const r = ov.getBoundingClientRect();
        const pad = 6;
        const frac = clamp((e.clientX - r.left - pad) / Math.max(1, r.width - pad * 2), 0, 1);
        seekPipaTo(lerp(pipaStage.songStart, pipaStage.songEnd, frac), commit);
      };
      ov.addEventListener('pointerdown', e => {
        draggingOv = true; pipaSeeking = true;
        ov.classList.add('is-dragging');
        ov.setPointerCapture?.(e.pointerId);
        seekFromOv(e, false);
      });
      ov.addEventListener('pointermove', e => { if (draggingOv) seekFromOv(e, false); });
      const finishOv = e => {
        if (!draggingOv) return;
        draggingOv = false; pipaSeeking = false;
        ov.classList.remove('is-dragging');
        seekFromOv(e, true);
      };
      ov.addEventListener('pointerup', finishOv);
      ov.addEventListener('pointercancel', () => {
        draggingOv = false; pipaSeeking = false;
        ov.classList.remove('is-dragging');
        seekPipaTo(pipaTime, true);
      });
    }
  })();

  // Act IV 《壁上观》 Stage Interactions
  function setBsgTrack(nextTrack) {
    bsgTrack = nextTrack || 'chorus';
    document.querySelectorAll('[data-bsg-track]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bsgTrack === bsgTrack)));
    bsgCamInited = false;
    drawBsgStage();
    if (currentStoryAct === 4 || window.innerWidth <= 1080) renderHeroHeadForAct(4);
  }

  function seekBsgTo(sec, commitAudio = true) {
    if (!bsgStage) return;
    const st0 = bsgStage.songStart ?? 0, st1 = bsgStage.songEnd ?? 213.44;
    bsgTime = clamp(sec, st0, st1 - 0.1);
    if (commitAudio) {
      const maxT = Number.isFinite(bsgAudio.duration) && bsgAudio.duration > 1 ? bsgAudio.duration - 0.1 : st1;
      const tSeek = clamp(bsgTime, 0, maxT);
      if (bsgAudio.readyState >= 1) {
        try { bsgAudio.currentTime = tSeek; } catch { /* noop */ }
      }
      if (bsgBgmAudio.readyState >= 1) {
        try { bsgBgmAudio.currentTime = tSeek; } catch { /* noop */ }
        bsgBgmAudio.playbackRate = 1.0;
      }
    }
    drawBsgStage();
    if (currentStoryAct === 4 || window.innerWidth <= 1080) renderHeroHeadForAct(4);
  }
  window.__BSG_DEBUG_SEEK__ = sec => seekBsgTo(sec, false);

  document.querySelector('#bsg-play-btn')?.addEventListener('click', toggleBsgPlay);
  (() => {
    const wrap = document.querySelector('#bsg-vol-wrap');
    const btn = document.querySelector('#bsg-vol-btn');
    const pop = document.querySelector('#bsg-vol-pop');
    const slVoc = document.querySelector('#bsg-vol-vocal');
    const slBgm = document.querySelector('#bsg-vol-bgm');
    const rst = document.querySelector('#bsg-vol-reset');
    if (!wrap || !btn || !pop) return;
    const setOpen = open => {
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    };
    btn.addEventListener('click', e => {
      e.stopPropagation();
      setOpen(pop.hidden);
    });
    pop.addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', e => {
      if (!pop.hidden && !wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !pop.hidden) setOpen(false);
    });
    slVoc?.addEventListener('input', () => {
      bsgVocalPct = clamp(Number(slVoc.value) || 0, 0, 200);
      applyBsgMixerGains(false);
    });
    slBgm?.addEventListener('input', () => {
      bsgBgmPct = clamp(Number(slBgm.value) || 0, 0, 200);
      applyBsgMixerGains(false);
    });
    rst?.addEventListener('click', () => {
      bsgVocalPct = 100;
      bsgBgmPct = 100;
      if (slVoc) slVoc.value = '100';
      if (slBgm) slBgm.value = '100';
      applyBsgMixerGains(false);
    });
    applyBsgMixerGains(true);
  })();
  document.querySelectorAll('[data-bsg-track]').forEach(btn => {
    btn.addEventListener('click', () => setBsgTrack(btn.dataset.bsgTrack || 'chorus'));
  });
  document.querySelectorAll('[data-bsg-voice]').forEach(btn => {
    btn.addEventListener('click', () => {
      const vid = btn.dataset.bsgVoice;
      if (!vid) return;
      setBsgTrack(bsgTrack === vid ? 'chorus' : vid);
    });
  });
  document.querySelectorAll('[data-bsg-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      bsgKeyMode = btn.dataset.bsgKey || 'note';
      document.querySelectorAll('[data-bsg-key]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      drawBsgStage();
    });
  });
  document.querySelectorAll('[data-bsg-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetSec = Number(btn.dataset.bsgJump);
      if (Number.isFinite(targetSec)) {
        bsgCamInited = false;
        seekBsgTo(targetSec, true);
      }
    });
  });

  (() => {
    const rc = document.querySelector('#bsg-roll-canvas');
    if (rc) {
      let dragging = false, startX = 0, startT = 0;
      rc.addEventListener('pointerdown', e => {
        if (!bsgStage) return;
        dragging = true; bsgSeeking = true; startX = e.clientX; startT = bsgTime;
        rc.setPointerCapture?.(e.pointerId);
      });
      rc.addEventListener('pointermove', e => {
        if (!dragging || !bsgStage) return;
        const dx = e.clientX - startX;
        const span = rc.clientWidth < 520 ? 3.8 : 6.0;
        seekBsgTo(startT - (dx / Math.max(1, rc.clientWidth)) * span, false);
      });
      const finishRoll = () => {
        if (!dragging) return;
        dragging = false; bsgSeeking = false;
        seekBsgTo(bsgTime, true);
      };
      rc.addEventListener('pointerup', finishRoll);
      rc.addEventListener('pointercancel', finishRoll);
    }

    const ov = document.querySelector('#bsg-overview-canvas');
    if (ov) {
      let draggingOv = false;
      const seekFromOv = (e, commit) => {
        if (!bsgStage) return;
        const r = ov.getBoundingClientRect();
        const pad = 6;
        const frac = clamp((e.clientX - r.left - pad) / Math.max(1, r.width - pad * 2), 0, 1);
        seekBsgTo(lerp(bsgStage.songStart ?? 0, bsgStage.songEnd ?? 213.44, frac), commit);
      };
      ov.addEventListener('pointerdown', e => {
        draggingOv = true; bsgSeeking = true;
        ov.classList.add('is-dragging');
        ov.setPointerCapture?.(e.pointerId);
        seekFromOv(e, false);
      });
      ov.addEventListener('pointermove', e => { if (draggingOv) seekFromOv(e, false); });
      const finishOv = e => {
        if (!draggingOv) return;
        draggingOv = false; bsgSeeking = false;
        ov.classList.remove('is-dragging');
        seekFromOv(e, true);
      };
      ov.addEventListener('pointerup', finishOv);
      ov.addEventListener('pointercancel', () => {
        draggingOv = false; bsgSeeking = false;
        ov.classList.remove('is-dragging');
        seekBsgTo(bsgTime, true);
      });
    }
  })();

  window.addEventListener('voxfigura:lang-change', () => {
    refreshAct1Status();
    refreshDualStaticText();
    renderHeroHeadForAct(2);
    const pBtn = document.querySelector('#pipa-play-btn');
    if (pBtn) pBtn.textContent = pipaPlaying
      ? t('hero.act3.pause', null, '❚❚ 暂停演唱')
      : t('hero.act3.play', null, '▶ 播放演唱');
    drawPipaStage();
    const bBtn = document.querySelector('#bsg-play-btn');
    if (bBtn) bBtn.textContent = bsgPlaying
      ? t('hero.act4.pause', null, '❚❚ 暂停合唱')
      : t('hero.act4.play', null, '▶ 播放合唱');
    bsgLastDom = {};
    drawBsgStage();
  });

  Promise.all([
    i18nReady(),
    headReady,
    loadJSON('media/examples/pipa-stage.json'),
    loadJSON('media/examples/experiment-atlas.json'),
    loadJSON('media/examples/bishangguan-stage.json').catch(() => null),
  ]).then(([, , pipa, exp, bsg]) => {
    pipaStage = pipa;
    expAtlas = exp;
    bsgStage = bsg;
    pipaTime = pipa.defaultTime || 62.75;
    if (bsg) bsgTime = bsg.defaultTime || 191.50;
    updateStoryScroll();
    refreshAct1Status();
    refreshDualStaticText();
    renderHeroHeadForAct(1);
    renderHeroHeadForAct(2);
    renderHeroHeadForAct(3);
    if (bsg) renderHeroHeadForAct(4);
    renderHeroHeadForAct(currentStoryAct);
    drawPipaStage();
    if (bsg) drawBsgStage();
    if (pipa?.tract?.file) {
      fetch(withVer(pipa.tract.file)).then(r => (r.ok ? r.arrayBuffer() : null)).then(ab => {
        if (!ab) return;
        pipaTractBin = new Int16Array(ab);
        if (currentStoryAct === 3 || window.innerWidth <= 1080) renderHeroHeadForAct(3);
      }).catch(() => {});
    }
    if (bsg?.tract?.file) {
      fetch(withVer(bsg.tract.file)).then(r => (r.ok ? r.arrayBuffer() : null)).then(ab => {
        if (!ab) return;
        bsgTractBin = new Int16Array(ab);
        bsgLastHeadKey = '';
        if (currentStoryAct === 4 || window.innerWidth <= 1080) renderHeroHeadForAct(4);
      }).catch(() => {});
    }
  }).catch(() => {});

  /* ==========================================================================
   * 2. CHAPTER 04: FULL-BLEED PHONETIC EXPLORE M33 NEURAL IPA READER (#explore-live)
   *    Uses synthesized multi-syllable / full-sentence showcase excerpts
   * ========================================================================== */
  (() => {
    const titleEl = document.querySelector('#zh-title');
    const bodyEl = document.querySelector('#zh-body');
    const symEl = document.querySelector('#zh-sym');
    const metaEl = document.querySelector('#zh-meta');
    const noteEl = document.querySelector('#zh-note');
    const tractSvg = document.querySelector('#zh-tract-svg');
    const playBtn = document.querySelector('#zh-play');
    const progFill = document.querySelector('#zh-prog-fill');
    if (!bodyEl) return;

    const audio = new Audio();
    audio.preload = 'none';
    let zhClips = new Map();
    let curClip = null;
    let activeArticleKey = 'coart';
    let zhRaf = 0;

    const stopZh = () => {
      cancelAnimationFrame(zhRaf);
      audio.pause();
      if (playBtn) playBtn.textContent = t('ch04.playPhrase', null, '▶ 播放合成整句');
      if (progFill) progFill.style.width = '0%';
      bodyEl.querySelectorAll('.ipa-pill-inline').forEach(b => b.classList.remove('is-playing'));
      if (curClip) paintZhAtFrac(curClip, 0.42);
    };
    registerAudio('zhihu', stopZh);
    audio.addEventListener('ended', stopZh);

    const ARTICLE_DEFAULTS = {
      coart: 'chunjiang',
      voqs: 'voqs_triad',
      dialect: 'yue_yatgo',
      oldzh: 'xiyou_changchu',
    };

    function paintZhAtFrac(clip, frac) {
      if (!clip?.anim || !tractSvg) return;
      const pose = sampleAnimAtFrac(clip.anim, frac);
      if (pose) {
        paintFiguraHead(tractSvg, pose, {
          viewBox: STAGE_HEAD_VB,
          headFill: '#f4ead8',
          headOpacity: 0.94,
          tongues: [{ pts: pose.contours.tongue, color: '#e5482b', width: 0.34 }],
        });
      }
    }

    function updateZhClipMeta(clip) {
      if (!clip) return;
      const clipTitle = t('explore.sample.clip.' + clip.id + '.title', null, clip.title);
      const clipNote = t('explore.sample.clip.' + clip.id + '.note', null, clip.note)
        .replace(/^(?:语音学解析|解析)?(?:语音学)?批注[：:]\s*/, '');
      if (symEl) symEl.textContent = clip.ipa;
      if (metaEl) metaEl.textContent = `${clipTitle} · ${clip.duration.toFixed(2)} s`;
      if (noteEl) {
        noteEl.innerHTML = `<strong>${t('ch04.notePrefix', null, '语音学解析批注：')}</strong>${clipNote}`;
      }
    }

    function selectZhClip(id, shouldPlay) {
      const clip = zhClips.get(id);
      if (!clip) return;
      stopZh();
      curClip = clip;
      updateZhClipMeta(clip);
      paintZhAtFrac(clip, 0.42);
      if (shouldPlay) playZhClip(clip);
    }

    function playZhClip(clip) {
      if (!clip) return;
      stopAllAudio('zhihu');
      cancelAnimationFrame(zhRaf);
      audio.src = withVer(clip.audio);
      audio.currentTime = 0;
      if (playBtn) playBtn.textContent = t('ch04.pausePhrase', null, '❚❚ 暂停整句');
      bodyEl.querySelectorAll('.ipa-pill-inline').forEach(b => b.classList.toggle('is-playing', b.dataset.zhClip === clip.id));
      const tick = () => {
        if (audio.paused || curClip !== clip) return;
        const dur = audio.duration || clip.duration || 1;
        const frac = clamp(audio.currentTime / dur, 0, 1);
        paintZhAtFrac(clip, frac);
        if (progFill) progFill.style.width = `${(frac * 100).toFixed(1)}%`;
        if (!audio.ended) zhRaf = requestAnimationFrame(tick);
      };
      audio.play().then(() => { zhRaf = requestAnimationFrame(tick); }).catch(stopZh);
    }

    function renderArticleMarkup(key) {
      activeArticleKey = ARTICLE_DEFAULTS[key] ? key : 'coart';
      document.querySelectorAll('[data-zh-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.zhTab === activeArticleKey)));
      if (titleEl) titleEl.textContent = t(`explore.sample.article.${activeArticleKey}.title`, null, titleEl.textContent);
      const html = t(`explore.sample.article.${activeArticleKey}.html`, null, '');
      if (html) bodyEl.innerHTML = html;
      bodyEl.querySelectorAll('[data-zh-clip]').forEach(btn => {
        btn.addEventListener('click', () => selectZhClip(btn.dataset.zhClip, true));
        if (curClip && !audio.paused && btn.dataset.zhClip === curClip.id) {
          btn.classList.add('is-playing');
        }
      });
    }

    function loadArticle(key) {
      renderArticleMarkup(key);
      selectZhClip(ARTICLE_DEFAULTS[activeArticleKey], false);
    }

    document.querySelectorAll('[data-zh-tab]').forEach(b => b.addEventListener('click', () => loadArticle(b.dataset.zhTab)));
    playBtn?.addEventListener('click', () => {
      if (!curClip) return;
      if (!audio.paused) stopZh();
      else playZhClip(curClip);
    });

    window.addEventListener('voxfigura:lang-change', () => {
      if (!zhClips.size) return;
      renderArticleMarkup(activeArticleKey);
      if (curClip) updateZhClipMeta(curClip);
      if (playBtn) {
        playBtn.textContent = !audio.paused
          ? t('ch04.pausePhrase', null, '❚❚ 暂停整句')
          : t('ch04.playPhrase', null, '▶ 播放合成整句');
      }
    });

    Promise.all([i18nReady(), headReady, loadJSON('media/examples/zhihu-live.json')]).then(([, , d]) => {
      zhClips = new Map((d.clips || []).map(c => [c.id, c]));
      loadArticle('coart');
    }).catch(() => {});
  })();

  /* ==========================================================================
   * 3. CHAPTER 05: DEEP-INDIGO REAL-SPEECH POSTER THEATER (#lab)
   *    29 Real Vowels | Massive Live-Animated 5-Step Continuum | 28 Specimens
   * ========================================================================== */
  (() => {
    const tabBtns = [...document.querySelectorAll('[data-lab-tab]')];
    const panels = [...document.querySelectorAll('[data-lab-panel]')];
    const redrawHooks = {};

    function switchTab(id) {
      stopAllAudio(null);
      tabBtns.forEach(b => b.setAttribute('aria-selected', String(b.dataset.labTab === id)));
      panels.forEach(p => { p.hidden = p.dataset.labPanel !== id; });
      if (id === 'vowels') ensureVowels();
      if (id === 'continuum') ensureContinuum();
      if (id === 'specimens') ensureSpecimens();
      requestAnimationFrame(() => redrawHooks[id]?.());
    }
    tabBtns.forEach(b => b.addEventListener('click', () => switchTab(b.dataset.labTab)));

    /* --- Tab 1: 29 Real-Human Vowels F1-F2 Darkroom --- */
    const vsCanvas = document.querySelector('#vowel-space-canvas');
    const vsSvg = document.querySelector('#vowel-tract-svg');
    const vsPills = document.querySelector('#vs-pills');
    const vsPlay = document.querySelector('#vs-play');
    const vsPairBtn = document.querySelector('#vs-pair-toggle');
    let vsData = null, vsById = new Map(), activeV = null, vsOverlay = true, dots = [], vsRaf = 0;
    const vsAudio = new Audio(); vsAudio.preload = 'none';
    const stopVs = () => { cancelAnimationFrame(vsRaf); vsAudio.pause(); if (vsPlay) vsPlay.textContent = t('ch05.vowels.play', null, '▶ 试听真人元音'); };
    registerAudio('vowels', stopVs);
    vsAudio.addEventListener('ended', () => { stopVs(); renderVsTract(null); });

    function drawVsPlot() {
      const s = setupCanvas(vsCanvas);
      if (!s || !vsData) return;
      const { ctx, w, h } = s;
      const padL = 46, padR = 24, padT = 28, padB = 34;
      const pw = w - padL - padR, ph = h - padT - padB;
      // Logarithmic F1–F2 vowel space (matching auditory/acoustic phonetics convention)
      const lnF2Hi = Math.log(2300), lnF2Lo = Math.log(500);
      const lnF1Lo = Math.log(220), lnF1Hi = Math.log(880);
      const xOf = f2 => padL + ((lnF2Hi - Math.log(clamp(f2, 480, 2400))) / (lnF2Hi - lnF2Lo)) * pw;
      const yOf = f1 => padT + ((Math.log(clamp(f1, 210, 920)) - lnF1Lo) / (lnF1Hi - lnF1Lo)) * ph;

      // Dark-indigo logarithmic acoustic grid
      ctx.strokeStyle = 'rgba(244, 234, 216, 0.10)';
      ctx.lineWidth = 1;
      ctx.font = '10.5px VoxMono,monospace';
      ctx.fillStyle = 'rgba(244, 234, 216, 0.62)';
      for (const f1 of [250, 350, 500, 650, 850]) {
        const y = yOf(f1);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.textAlign = 'right'; ctx.fillText(String(f1), padL - 7, y + 3.5);
      }
      for (const f2 of [2200, 1800, 1400, 1000, 750, 550]) {
        const x = xOf(f2);
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, h - padB); ctx.stroke();
        ctx.textAlign = 'center'; ctx.fillText(String(f2), x, padT - 10);
      }
      ctx.font = `600 11px ${canvasSansFont()}`;
      ctx.fillStyle = 'rgba(244, 234, 216, 0.72)';
      ctx.textAlign = 'left'; ctx.fillText(t('ch05.vowels.axisFront', null, '← 前元音（高 F2 · 对数坐标）'), padL, h - 10);
      ctx.textAlign = 'right'; ctx.fillText(t('ch05.vowels.axisBack', null, '后元音（低 F2） →'), w - padR, h - 10);

      const hull = ['v_i', 'v_e', 'v_ɛ', 'v_æ', 'v_a', 'v_ac', 'v_ɑ', 'v_ɒ', 'v_ɔ', 'v_o', 'v_u', 'v_ɯ', 'v_ɨ'].map(id => vsById.get(id)).filter(Boolean);
      if (hull.length >= 3) {
        ctx.beginPath();
        hull.forEach((v, i) => (i ? ctx.lineTo(xOf(v.f2), yOf(v.f1)) : ctx.moveTo(xOf(v.f2), yOf(v.f1))));
        ctx.closePath();
        ctx.fillStyle = 'rgba(244, 234, 216, 0.05)'; ctx.fill();
        ctx.strokeStyle = 'rgba(244, 234, 216, 0.28)'; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
      }

      const partner = vsOverlay && activeV?.pair ? vsById.get(activeV.pair) : null;
      if (activeV && partner) {
        ctx.beginPath(); ctx.moveTo(xOf(activeV.f2), yOf(activeV.f1)); ctx.lineTo(xOf(partner.f2), yOf(partner.f1));
        ctx.strokeStyle = '#f26444'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
      }

      dots = [];
      for (const v of vsData.vowels) {
        const x = xOf(v.f2), y = yOf(v.f1);
        const isAct = activeV && v.id === activeV.id;
        const isPart = partner && v.id === partner.id;
        dots.push({ v, x, y });
        if (isAct || isPart) {
          ctx.beginPath(); ctx.arc(x, y, isAct ? 14 : 11, 0, Math.PI * 2);
          ctx.fillStyle = isAct ? 'rgba(242, 100, 68, 0.26)' : 'rgba(96, 165, 250, 0.22)'; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(x, y, isAct ? 6.2 : 4.4, 0, Math.PI * 2);
        ctx.fillStyle = v.rounded ? '#f26444' : '#60a5fa'; ctx.fill();
        ctx.lineWidth = isAct ? 2.2 : 1.2; ctx.strokeStyle = isAct ? '#f4ead8' : '#0f1830'; ctx.stroke();
        ctx.font = (isAct ? '700 16px' : '500 12.5px') + ' VoxIPA,"Doulos SIL",serif';
        ctx.fillStyle = isAct ? '#f4ead8' : 'rgba(244, 234, 216, 0.78)';
        ctx.textAlign = 'center';
        ctx.fillText(v.symbol, x, y - (isAct ? 13 : 9));
      }
    }

    function renderVsTract(frac = null) {
      if (!activeV || !vsSvg) return;
      const st = frac === null
        ? extractAnimFrame(activeV.anim, activeV.steadyIdx)
        : sampleAnimAtFrac(activeV.anim, frac);
      const partner = vsOverlay && activeV.pair ? vsById.get(activeV.pair) : null;
      const ov = partner ? extractAnimFrame(partner.anim, partner.steadyIdx) : null;
      const tongues = [];
      if (ov) tongues.push({ pts: ov.contours.tongue, color: '#60a5fa', width: 0.24, dash: '0.32 0.24', opacity: 0.85 });
      if (st) tongues.push({ pts: st.contours.tongue, color: '#e5482b', width: 0.34 });
      paintFiguraHead(vsSvg, st, { viewBox: STAGE_HEAD_VB, headFill: '#f4ead8', tongues });
    }

    function updateVsText(v) {
      if (!v) return;
      const vName = t('specimen.vowel.' + v.id + '.name', null, v.name);
      const vNote = t('specimen.vowel.' + v.id + '.note', null, v.note);
      document.querySelector('#vs-f1').textContent = `${v.f1.toFixed(1)} Hz`;
      document.querySelector('#vs-f2').textContent = `${v.f2.toFixed(1)} Hz`;
      document.querySelector('#vs-f3').textContent = `${v.f3.toFixed(1)} Hz`;
      document.querySelector('#vs-class').textContent = `${v.ipa} · ${vName}`;
      document.querySelector('#vs-summary').textContent = t('ch05.vowels.summaryFmt', { ipa: v.ipa, name: vName, note: vNote }, `${v.ipa} ${vName}元音：${vNote}`);
      const partner = v.pair ? vsById.get(v.pair) : null;
      if (vsPairBtn) {
        vsPairBtn.hidden = !partner;
        if (partner) {
          vsPairBtn.textContent = vsOverlay
            ? t('ch05.vowels.pairOn', { ipa: partner.ipa }, `已叠合 ${partner.ipa}`)
            : t('ch05.vowels.pairOff', { ipa: partner.ipa }, `叠合 ${partner.ipa}`);
        }
      }
      document.querySelector('#vs-cue').textContent = partner
        ? t('ch05.vowels.cuePair', { ipa: partner.ipa, df2: Math.round(partner.f2 - v.f2), df3: Math.round(partner.f3 - v.f3) }, `对比 ${partner.ipa}：ΔF2 ${Math.round(partner.f2 - v.f2)} Hz · ΔF3 ${Math.round(partner.f3 - v.f3)} Hz`)
        : t('ch05.vowels.cueSteady', null, 'Praat Burg 稳态核实测');
    }

    function selectVs(id, play) {
      const v = vsById.get(id); if (!v) return;
      stopVs(); activeV = v;
      vsPills?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vsId === v.id)));
      updateVsText(v);
      drawVsPlot(); renderVsTract(null);
      if (play) playVs();
    }

    function playVs() {
      if (!activeV) return;
      stopAllAudio('vowels'); stopVs();
      vsAudio.src = withVer(activeV.audio); vsAudio.currentTime = 0;
      vsPlay.textContent = t('ch05.vowels.pause', null, '❚❚ 暂停');
      const tick = () => {
        if (vsAudio.paused || !activeV) return;
        renderVsTract(clamp(vsAudio.currentTime / (vsAudio.duration || activeV.duration || 1), 0, 1));
        if (!vsAudio.ended) vsRaf = requestAnimationFrame(tick);
      };
      vsAudio.play().then(() => { vsRaf = requestAnimationFrame(tick); }).catch(stopVs);
    }

    let vsPromise = null;
    function ensureVowels() {
      if (!vsPromise && vsCanvas) {
        vsPromise = Promise.all([i18nReady(), headReady, loadJSON('media/examples/vowel-space.json')]).then(([, , d]) => {
          vsData = d; vsById = new Map(d.vowels.map(v => [v.id, v]));
          vsPills.innerHTML = d.vowels.map(v => `<button type="button" class="vp-pill" data-vs-id="${v.id}" aria-pressed="false">${v.ipa}</button>`).join('');
          vsPills.querySelectorAll('button').forEach(b => b.addEventListener('click', () => selectVs(b.dataset.vsId, true)));
          selectVs('v_i', false);
        });
      }
      return vsPromise;
    }
    vsCanvas?.addEventListener('click', e => {
      const r = vsCanvas.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      let best = null, bd = 28;
      for (const pt of dots) { const d = Math.hypot(pt.x - mx, pt.y - my); if (d < bd) { bd = d; best = pt.v; } }
      if (best) selectVs(best.id, true);
    });
    vsPlay?.addEventListener('click', () => { if (!vsAudio.paused) stopVs(); else playVs(); });
    vsPairBtn?.addEventListener('click', () => { vsOverlay = !vsOverlay; if (activeV) selectVs(activeV.id, false); });
    if (vsCanvas) new ResizeObserver(drawVsPlot).observe(vsCanvas);
    redrawHooks.vowels = () => { drawVsPlot(); renderVsTract(null); };

    /* --- Tab 2: MASSIVE LIVE-ANIMATED 5-STEP CONTINUUM (算 → swan) --- */
    const contBtns = [...document.querySelectorAll('[data-cont-cell]')];
    const contSeqBtn = document.querySelector('#cont-play-seq');
    const contState = document.querySelector('#cont-state');
    const contSvg = document.querySelector('#cont-tract-svg');
    const contBigPct = document.querySelector('#cont-big-pct');
    const contBigSub = document.querySelector('#cont-big-sub');
    const contPhasePill = document.querySelector('#cont-phase-pill');
    const contProgFill = document.querySelector('#cont-prog-fill');

    const STEP_FRACS = [0, 0.22, 0.56, 0.78, 1];
    const STEP_COLORS = ['#e5482b', '#cf5666', '#9b64b8', '#6882e4', '#60a5fa'];
    const stepFullLabel = (si) => t(`example.ch05.cont.step.${si}.full`, null, contBtns[si]?.dataset?.label || '');

    let contManifest = null, contAudio = null, contIdx = null, contActiveStep = 2, contRaf = 0;

    function phaseLabelFor(timeFrac, morphW) {
      if (timeFrac < 0.22) return t('ch05.cont.phaseS', null, '起音 [s]');
      if (timeFrac < 0.40) return t('ch05.cont.phaseW', null, '合口 [w]');
      if (timeFrac < 0.70) {
        return morphW < 0.35
          ? t('ch05.cont.phaseA', null, '元音核 [a]')
          : morphW > 0.65
            ? t('ch05.cont.phaseOh', null, '元音核 [ɒ]')
            : t('ch05.cont.phaseTrans', null, '元音过渡 [a→ɒ]');
      }
      return t('ch05.cont.phaseN', null, '鼻尾 [n]');
    }

    function renderContTract(stepIdx, timeFrac = 0.48) {
      if (!contSvg || !expAtlas) return;
      const si = clamp(stepIdx, 0, STEP_FRACS.length - 1);
      const w = STEP_FRACS[si];
      contActiveStep = si;
      const stA = sampleAnimAtFrac(expAtlas.suan.anim, timeFrac);
      const stB = sampleAnimAtFrac(expAtlas.swan.anim, timeFrac);
      const mid = lerpPose(stA, stB, w);
      if (mid) {
        paintFiguraHead(contSvg, mid, {
          viewBox: STAGE_HEAD_VB,
          headFill: '#f4ead8',
          headOpacity: 0.96,
          tongues: [
            { pts: stA.contours.tongue, color: 'rgba(229, 72, 43, 0.30)', width: 0.16, dash: '0.26 0.20' },
            { pts: stB.contours.tongue, color: 'rgba(96, 165, 250, 0.34)', width: 0.16, dash: '0.26 0.20' },
            { pts: mid.contours.tongue, color: STEP_COLORS[si], width: 0.36 },
          ],
        });
      }
      if (contBigPct) contBigPct.textContent = `${Math.round(w * 100)}%`;
      if (contBigSub) contBigSub.textContent = stepFullLabel(si);
      if (contPhasePill) contPhasePill.textContent = phaseLabelFor(timeFrac, w);
    }

    const stopCont = () => {
      cancelAnimationFrame(contRaf);
      if (contAudio) { contAudio.pause(); contAudio = null; }
      contIdx = null;
      contBtns.forEach((b, i) => {
        b.classList.remove('is-playing');
        b.setAttribute('aria-pressed', String(i === contActiveStep));
      });
      if (contSeqBtn) { contSeqBtn.setAttribute('aria-pressed', 'false'); contSeqBtn.textContent = t('ch05.cont.playSeq', null, '▶ 顺序连播五格'); }
      if (contProgFill) contProgFill.style.width = '0%';
      renderContTract(contActiveStep, 0.48);
    };
    registerAudio('continuum', stopCont);

    function playCont(idx) {
      if (!contManifest) return;
      if (contAudio && contIdx === idx) { stopCont(); return; }
      stopAllAudio('continuum');
      cancelAnimationFrame(contRaf);
      if (contAudio) { contAudio.pause(); contAudio = null; }

      const isSeq = idx === -1;
      const file = isSeq ? contManifest.sequence : contManifest.steps[idx].file;
      const pl = new Audio(withVer(`media/tour/swan-steps/${file}`));
      contAudio = pl;
      contIdx = idx;

      if (isSeq) {
        contSeqBtn.setAttribute('aria-pressed', 'true');
        contSeqBtn.textContent = t('ch05.cont.stopSeq', null, '❚❚ 停止连播');
        contState.textContent = t('ch05.cont.playingSeq', null, '正在顺序连播五格连续统，左侧声道全程随播放实时构音…');
      } else {
        contSeqBtn.setAttribute('aria-pressed', 'false');
        contSeqBtn.textContent = t('ch05.cont.playSeq', null, '▶ 顺序连播五格');
        contBtns.forEach((b, i) => {
          b.setAttribute('aria-pressed', String(i === idx));
          b.classList.toggle('is-playing', i === idx);
        });
        contState.textContent = t('ch05.cont.playingStep', { label: stepFullLabel(idx) }, `正在试听 ${stepFullLabel(idx)} · 实时构音动画同步中`);
        renderContTract(idx, 0.02);
      }

      pl.addEventListener('ended', () => { if (contAudio === pl) stopCont(); }, { once: true });

      const follow = () => {
        if (contAudio !== pl || pl.paused) return;
        const sr = contManifest.sampleRate || 48000;
        if (isSeq) {
          const pos = pl.currentTime * sr;
          const totalFrames = contManifest.steps[contManifest.steps.length - 1].startFrame + contManifest.steps[contManifest.steps.length - 1].frames;
          if (contProgFill) contProgFill.style.width = `${(clamp(pos / Math.max(1, totalFrames), 0, 1) * 100).toFixed(1)}%`;
          let si = contManifest.steps.findIndex(st => pos >= st.startFrame && pos < st.startFrame + st.frames);
          if (si >= 0) {
            const st = contManifest.steps[si];
            const tf = clamp((pos - st.startFrame) / Math.max(1, st.frames), 0, 1);
            contBtns.forEach((b, i) => {
              b.setAttribute('aria-pressed', String(i === si));
              b.classList.toggle('is-playing', i === si);
            });
            renderContTract(si, tf);
          } else {
            // Brief silence gap between steps: hold next step onset calmly
            const nxt = contManifest.steps.findIndex(st => st.startFrame > pos);
            if (nxt >= 0) renderContTract(nxt, 0.04);
          }
        } else {
          const st = contManifest.steps[idx];
          const dur = (pl.duration && Number.isFinite(pl.duration)) ? pl.duration : (st.frames / sr);
          const tf = clamp(pl.currentTime / Math.max(0.05, dur), 0, 1);
          if (contProgFill) contProgFill.style.width = `${(tf * 100).toFixed(1)}%`;
          renderContTract(idx, tf);
        }
        contRaf = requestAnimationFrame(follow);
      };

      pl.play().then(() => { contRaf = requestAnimationFrame(follow); }).catch(stopCont);
    }

    let contPromise = null;
    function ensureContinuum() {
      if (!contPromise && contBtns.length) {
        contPromise = Promise.all([i18nReady(), headReady, loadJSON('media/tour/swan-steps/index.json')]).then(([, , m]) => {
          contManifest = m;
          contBtns.forEach((b, i) => {
            b.disabled = false;
            if (m.steps[i]?.peaks) drawMiniWave(b.querySelector('canvas'), m.steps[i].peaks, STEP_COLORS[i]);
            b.addEventListener('click', () => playCont(i));
          });
          if (contSeqBtn) {
            contSeqBtn.disabled = false;
            contSeqBtn.addEventListener('click', () => playCont(-1));
          }
          renderContTract(2, 0.48);
          contBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === 2)));
          contState.textContent = t('example.ch05.cont.ready', null, '两端点取自真人「算」与 swan 声道重构；点击任意格或连播五格，观察左侧声道全程构音动画。');
        });
      }
      return contPromise;
    }
    redrawHooks.continuum = () => {
      ensureContinuum()?.then(() => {
        if (contManifest) {
          contBtns.forEach((b, i) => {
            if (contManifest.steps[i]?.peaks) drawMiniWave(b.querySelector('canvas'), contManifest.steps[i].peaks, STEP_COLORS[i]);
          });
        }
        renderContTract(contActiveStep, 0.48);
      });
    };

    /* --- Tab 3: Full 261 Real-Human IPA Atlas (Enlarged Proportional Head, No Waveform) --- */
    const specGrid = document.querySelector('#specimen-grid');
    const specSvg = document.querySelector('#spec-tract-svg');
    const specPlay = document.querySelector('#insp-play');
    const specSearch = document.querySelector('#spec-search');
    const specCountHint = document.querySelector('#spec-count-hint');
    let specBaseUrl = resolveAsset('app/ipa-references/');
    let specItems = [], curSpec = null, curAnim = null, specCat = 'plosives', specRaf = 0, specReqToken = 0;
    const animCache = new Map();
    const specAudio = new Audio(); specAudio.preload = 'none';
    const stopSpec = () => { cancelAnimationFrame(specRaf); specAudio.pause(); if (specPlay) specPlay.textContent = t('ch05.spec.play', null, '▶ 试听真人原音'); };
    const specName = (it) => t('specimen.ipa.' + it.id + '.name', null, it.name);
    const specNote = (it) => t('specimen.ipa.' + it.id + '.note', null, it.note);
    registerAudio('specimens', stopSpec);
    specAudio.addEventListener('ended', () => { stopSpec(); paintCurSpec(null); });

    async function loadSpecAnim(animId) {
      if (!animId) return null;
      if (animCache.has(animId)) return animCache.get(animId);
      try {
        const res = await fetch(`${specBaseUrl}anim/${animId}.json`);
        if (!res.ok) return null;
        const data = await res.json();
        const anim = data.animation || data;
        animCache.set(animId, anim);
        return anim;
      } catch {
        return null;
      }
    }

    function paintCurSpec(prog = null) {
      if (!curSpec || !specSvg || !curAnim?.frames?.length) return;
      const frac = (curSpec.hasAnim && prog !== null) ? prog : (curSpec.steadyFrac ?? 0.5);
      const st = sampleAnimAtFrac(curAnim, frac);
      if (!st) return;
      const tongues = [{ pts: st.contours.tongue, color: '#e5482b', width: 0.34 }];
      paintFiguraHead(specSvg, st, { viewBox: STAGE_HEAD_VB, headFill: '#f4ead8', tongues });
    }

    function updateSpecInspectorText(it) {
      if (!it) return;
      document.querySelector('#insp-symbol').textContent = it.ipa;
      document.querySelector('#insp-title').textContent = specName(it);
      document.querySelector('#insp-seq').textContent = it.seq;
      const srcLabel = it.hasAnim
        ? t('ch05.spec.srcAnim', { dur: it.dur.toFixed(2) }, `真人实录 · Vox2Tract-Lite 50 Hz 动态反演 · ${it.dur.toFixed(2)} s`)
        : t('ch05.spec.srcNonPulm', { dur: it.dur.toFixed(2) }, `非肺部气流 · 真人实录（同部位示意构音位） · ${it.dur.toFixed(2)} s`);
      document.querySelector('#insp-source').textContent = srcLabel;
      document.querySelector('#insp-note').textContent = specNote(it);
    }

    async function selectSpec(it, play) {
      curSpec = it; stopSpec();
      const tok = ++specReqToken;
      specGrid?.querySelectorAll('.spec-card').forEach(tc => tc.setAttribute('aria-pressed', String(tc.dataset.specId === it.id)));
      updateSpecInspectorText(it);

      const animId = it.hasAnim ? it.id : it.poseRef;
      const animPromise = loadSpecAnim(animId).then(anim => {
        if (tok !== specReqToken) return;
        curAnim = anim;
        paintCurSpec(null);
      });

      if (play) {
        stopAllAudio('specimens');
        specAudio.src = `${specBaseUrl}audio/${it.id}.mp3`;
        specAudio.currentTime = 0;
        if (specPlay) specPlay.textContent = t('ch05.spec.pause', null, '❚❚ 暂停');
        const tick = () => {
          if (specAudio.paused || !curSpec || tok !== specReqToken) return;
          if (curSpec.hasAnim) {
            paintCurSpec(clamp(specAudio.currentTime / (specAudio.duration || curSpec.dur || 1), 0, 1));
          }
          if (!specAudio.ended) specRaf = requestAnimationFrame(tick);
        };
        await animPromise;
        if (tok !== specReqToken) return;
        specAudio.play().then(() => { specRaf = requestAnimationFrame(tick); }).catch(stopSpec);
      }
    }

    function renderSpecGrid(cat, query = '', keepCurrent = false) {
      specCat = cat;
      const q = query.trim().toLowerCase();
      document.querySelectorAll('[data-spec-cat]').forEach(b => b.setAttribute('aria-selected', String(!q && b.dataset.specCat === cat)));
      const list = q
        ? specItems.filter(x =>
          x.ipa.toLowerCase().includes(q) ||
          specName(x).toLowerCase().includes(q) ||
          x.name.toLowerCase().includes(q) ||
          x.seq.toLowerCase().includes(q))
        : specItems.filter(x => x.cat === cat);
      if (specCountHint) {
        specCountHint.textContent = q
          ? t('ch05.spec.countSearch', { matched: list.length, total: specItems.length }, `全库匹配 ${list.length} / ${specItems.length} 项 · 点击即播真人原音`)
          : t('ch05.spec.countCat', { count: list.length, total: specItems.length }, `当前分类 ${list.length} 项（全库共 ${specItems.length} 项） · 221 条同步 50 Hz 动态声道重构`);
      }
      if (!list.length) {
        const safeQ = query.replace(/[<>&]/g, '');
        specGrid.innerHTML = `<div style="grid-column:1/-1;padding:24px;color:rgba(244,234,216,0.58);font-size:13px">${t('ch05.spec.emptySearch', { query: safeQ }, `未找到匹配「${safeQ}」的国际音标，可尝试输入音标符号或构音名称。`)}</div>`;
        return;
      }
      const tagAnim = t('ch05.spec.tagAnim', null, '50 Hz 声道');
      const tagAudio = t('ch05.spec.tagAudio', null, '真人实录');
      specGrid.innerHTML = list.map(it => `
        <button type="button" class="spec-card" data-spec-id="${it.id}" aria-pressed="${keepCurrent && curSpec && curSpec.id === it.id ? 'true' : 'false'}">
          <span class="spec-card-sym">${it.ipa}</span>
          <span class="spec-card-name">${specName(it)}</span>
          <span class="spec-card-tag">${it.hasAnim ? tagAnim : tagAudio} · ${it.seq}</span>
        </button>`).join('');
      specGrid.querySelectorAll('.spec-card').forEach((tile, i) => {
        tile.addEventListener('click', () => selectSpec(list[i], true));
      });
      if (keepCurrent && curSpec && list.some(x => x.id === curSpec.id)) {
        updateSpecInspectorText(curSpec);
      } else {
        selectSpec(list[0], false);
      }
    }

    let specPromise = null;
    function ensureSpecimens() {
      if (!specPromise && specGrid) {
        specPromise = Promise.all([i18nReady(), headReady, loadJSON('media/examples/ipa-atlas.json')]).then(([, , d]) => {
          specBaseUrl = resolveAsset(d.baseUrl || 'app/ipa-references/');
          specItems = d.items || [];
          renderSpecGrid(specCat, specSearch?.value || '');
        });
      }
      return specPromise;
    }
    document.querySelectorAll('[data-spec-cat]').forEach(b => b.addEventListener('click', () => {
      if (specSearch) specSearch.value = '';
      ensureSpecimens().then(() => renderSpecGrid(b.dataset.specCat, ''));
    }));
    specSearch?.addEventListener('input', () => ensureSpecimens().then(() => renderSpecGrid(specCat, specSearch.value)));
    specPlay?.addEventListener('click', () => { if (!specAudio.paused) stopSpec(); else if (curSpec) selectSpec(curSpec, true); });

    window.addEventListener('voxfigura:lang-change', () => {
      if (activeV) {
        updateVsText(activeV);
        if (vsPlay) vsPlay.textContent = !vsAudio.paused ? t('ch05.vowels.pause', null, '❚❚ 暂停') : t('ch05.vowels.play', null, '▶ 试听真人元音');
        drawVsPlot();
      }
      if (contManifest) {
        if (contBigSub) contBigSub.textContent = stepFullLabel(contActiveStep);
        if (contPhasePill) contPhasePill.textContent = phaseLabelFor(0.48, STEP_FRACS[contActiveStep]);
        if (contSeqBtn) {
          contSeqBtn.textContent = (contAudio && contIdx === -1 && !contAudio.paused)
            ? t('ch05.cont.stopSeq', null, '❚❚ 停止连播')
            : t('ch05.cont.playSeq', null, '▶ 顺序连播五格');
        }
        if (contState) {
          if (contAudio && !contAudio.paused) {
            contState.textContent = contIdx === -1
              ? t('ch05.cont.playingSeq', null, '正在顺序连播五格连续统，左侧声道全程随播放实时构音…')
              : t('ch05.cont.playingStep', { label: stepFullLabel(contIdx) }, `正在试听 ${stepFullLabel(contIdx)} · 实时构音动画同步中`);
          } else {
            contState.textContent = t('example.ch05.cont.ready', null, '两端点取自真人「算」与 swan 声道重构；点击任意格或连播五格，观察左侧声道全程构音动画。');
          }
        }
      }
      if (specItems.length) {
        renderSpecGrid(specCat, specSearch?.value || '', true);
        if (specPlay) specPlay.textContent = !specAudio.paused ? t('ch05.spec.pause', null, '❚❚ 暂停') : t('ch05.spec.play', null, '▶ 试听真人原音');
      }
    });

    const labSec = document.querySelector('#lab');
    if (labSec && 'IntersectionObserver' in window) {
      const obs = new IntersectionObserver(es => {
        if (es.some(e => e.isIntersecting)) { obs.disconnect(); ensureVowels(); }
      }, { rootMargin: '600px 0px' });
      obs.observe(labSec);
    } else {
      ensureVowels();
    }
  })();

  /* ==========================================================================
   * 4. CHAPTER 06: VoQS 14 SPECTROGRAMS + PLAY-GATED REAL-PARAM GLOTTIS (#voice)
   *    Idle = calm resting anatomical atlas (ZERO shivering before playback!)
   *    Playing = real 25 Hz M33 inverted glottal parameters at actual f0 Hz
   * ========================================================================== */
  (() => {
    const voqsRow = document.querySelector('#voice-voqs-row');
    const mixerRow = document.querySelector('#voice-mixer-row');
    const paper = document.querySelector('#scope-paper');
    const imgEl = document.querySelector('#scope-img');
    const playhead = document.querySelector('#scope-playhead');
    const playBtn = document.querySelector('#voice-play-btn');
    const labelEl = document.querySelector('#voice-label');
    const descEl = document.querySelector('#voice-desc');
    const timeEl = document.querySelector('#voice-time');

    const glCanvas = document.querySelector('#glottis-canvas');
    const glTag = document.querySelector('#glottis-mode-tag');
    const glCa = document.querySelector('#gl-ca'), glCaV = document.querySelector('#gl-ca-v');
    const glF0 = document.querySelector('#gl-f0'), glF0V = document.querySelector('#gl-f0-v');
    const glPr = document.querySelector('#gl-pr'), glPrV = document.querySelector('#gl-pr-v');

    const M27_AIR_DOTS = (() => {
      const pts = [];
      let seed = 20261122;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let i = 0; i < 190; i++) pts.push([rnd() * 2 - 1, rnd(), rnd()]);
      return pts;
    })();

    const GLOTTIS_PRESETS = {
      modal:    { tag: 'MODAL · V',          f0: 145, pr_pa: 1020, xb: 0.037, xt: 0.036, ca: 0.013, lag: 1.36, ra: 0.93, ps: 0.02, fl: 7,  shim: 1,  dp: 0.00, voiced: 1 },
      breathy:  { tag: 'BREATHY · V̤',        f0: 132, pr_pa: 920,  xb: 0.074, xt: 0.056, ca: 0.072, lag: 1.45, ra: 0.55, ps: -0.02,fl: 7,  shim: 2,  dp: 0.00, voiced: 1 },
      whispery: { tag: 'WHISPERY · Ṿ',       f0: 126, pr_pa: 1000, xb: 0.102, xt: 0.068, ca: 0.130, lag: 1.68, ra: 0.18, ps: -0.01,fl: 7,  shim: 2,  dp: 0.00, voiced: 1 },
      whisper:  { tag: 'WHISPER · W',        f0: 0,   pr_pa: 880,  xb: 0.098, xt: 0.064, ca: 0.145, lag: 1.70, ra: 0.00, ps: 0.00, fl: 0,  shim: 0,  dp: 0.00, voiced: 0 },
      falsetto: { tag: 'FALSETTO · F',       f0: 380, pr_pa: 880,  xb: 0.046, xt: 0.046, ca: 0.020, lag: 0.76, ra: 0.68, ps: 0.01, fl: 7,  shim: 1,  dp: 0.00, voiced: 1 },
      creaky:   { tag: 'CREAKY · V̰',         f0: 56,  pr_pa: 780,  xb: 0.030, xt: 0.028, ca: 0.004, lag: 1.58, ra: 0.84, ps: 0.04, fl: 14, shim: 18, dp: 0.38, voiced: 1 },
      pressed:  { tag: 'PRESSED · V͈',        f0: 162, pr_pa: 1280, xb: 0.020, xt: 0.020, ca: 0.002, lag: 1.52, ra: 0.94, ps: 0.05, fl: 6,  shim: 1,  dp: 0.00, voiced: 1 },
      raised:   { tag: 'RAISED LARYNX · L̝',  f0: 188, pr_pa: 1080, xb: 0.034, xt: 0.034, ca: 0.010, lag: 1.30, ra: 0.90, ps: 0.02, fl: 6,  shim: 1,  dp: 0.00, voiced: 1 },
      lowered:  { tag: 'LOWERED LARYNX · L̞', f0: 108, pr_pa: 960,  xb: 0.040, xt: 0.038, ca: 0.016, lag: 1.44, ra: 0.92, ps: 0.01, fl: 8,  shim: 1,  dp: 0.00, voiced: 1 },
    };

    const glState = {
      ...GLOTTIS_PRESETS.modal,
      t: 0,
      phase: 0,
      flowSub: 0,
      flowJet: 0,
    };
    let isVoicePlaying = false;
    let userOverrideUntil = 0;

    function resolveGlottisKey(id) {
      if (GLOTTIS_PRESETS[id]) return id;
      if (id.includes('whispery')) return 'whispery';
      if (id.includes('whisper')) return 'whisper';
      if (id.includes('creak')) return 'creaky';
      if (id.includes('falsetto')) return 'falsetto';
      if (id.includes('breathy')) return 'breathy';
      if (id.includes('pressed')) return 'pressed';
      if (id.includes('raised')) return 'raised';
      if (id.includes('lowered')) return 'lowered';
      return 'modal';
    }

    function syncGlottisSliders() {
      if (glCa) { glCa.value = String(clamp(Math.round(glState.ca * 1000), 0, 250)); glCaV.textContent = `${glState.ca.toFixed(3)} cm²`; }
      if (glF0) { glF0.value = String(clamp(Math.round(glState.f0 || 40), 40, 480)); glF0V.textContent = glState.f0 > 0 ? `${Math.round(glState.f0)} Hz` : t('ch06.aperiodic', null, '无周期'); }
      if (glPr) { glPr.value = String(clamp(Math.round(glState.pr_pa), 0, 1600)); glPrV.textContent = `${Math.round(glState.pr_pa)} Pa`; }
    }

    function applyGlottisPreset(id) {
      const key = resolveGlottisKey(id);
      const p = GLOTTIS_PRESETS[key];
      Object.assign(glState, p);
      glState.phase = 0;
      if (glTag) {
        const statusTxt = isVoicePlaying ? t('ch06.statusSync', null, '实频同步') : t('ch06.statusIdle', null, '待机');
        glTag.textContent = `${p.tag} · ${statusTxt}`;
      }
      syncGlottisSliders();
      drawRealisticGlottisCanvas(glCanvas, glState, 0, isVoicePlaying);
    }

    function applyRealGlottisFrameAt(sample, sec) {
      const track = sample?.glottis;
      if (!track || !track.length) return;
      const fps = sample.glottisFps || 25;
      const pos = clamp(sec * fps, 0, track.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(track.length - 1, i0 + 1);
      const u = pos - i0;
      const a = track[i0], b = track[i1];
      // Tuple: [0:f0, 1:pr_pa, 2:xb, 3:xt, 4:ca, 5:lag, 6:ra, 7:ps, 8:fl, 9:shim, 10:dp, 11:voiced]
      const voiced = (u < 0.5 ? a[11] : b[11]) > 0.5 ? 1 : 0;
      glState.voiced = voiced;
      glState.f0 = voiced ? lerp(a[0], b[0], u) : 0;
      glState.pr_pa = lerp(a[1], b[1], u);
      glState.xb = lerp(a[2], b[2], u);
      glState.xt = lerp(a[3], b[3], u);
      glState.ca = lerp(a[4], b[4], u);
      glState.lag = lerp(a[5], b[5], u);
      glState.ra = lerp(a[6], b[6], u);
      glState.ps = lerp(a[7], b[7], u);
      glState.fl = lerp(a[8], b[8], u);
      glState.shim = lerp(a[9], b[9], u);
      glState.dp = lerp(a[10], b[10], u);
      syncGlottisSliders();
    }

    glCa?.addEventListener('input', () => {
      userOverrideUntil = performance.now() + 2500;
      glState.ca = Number(glCa.value) / 1000;
      glState.xb = clamp(0.024 + glState.ca * 0.65, 0.018, 0.18);
      glState.xt = clamp(0.022 + glState.ca * 0.45, 0.018, 0.14);
      glCaV.textContent = `${glState.ca.toFixed(3)} cm²`;
      if (!isVoicePlaying) drawRealisticGlottisCanvas(glCanvas, glState, 0, false);
    });
    glF0?.addEventListener('input', () => {
      userOverrideUntil = performance.now() + 2500;
      glState.f0 = Number(glF0.value);
      glState.voiced = 1;
      if (glState.ra <= 0.05) glState.ra = 0.72;
      glF0V.textContent = `${glState.f0} Hz`;
      if (!isVoicePlaying) drawRealisticGlottisCanvas(glCanvas, glState, 0, false);
    });
    glPr?.addEventListener('input', () => {
      userOverrideUntil = performance.now() + 2500;
      glState.pr_pa = Number(glPr.value);
      glPrV.textContent = `${Math.round(glState.pr_pa)} Pa`;
      if (!isVoicePlaying) drawRealisticGlottisCanvas(glCanvas, glState, 0, false);
    });

    function drawRealisticGlottisCanvas(canvas, st, phase, playing) {
      const s = setupCanvas(canvas);
      if (!s) return;
      const { ctx, w, h } = s;

      const panelBg = '#fffcf6';
      const panelBgZero = 'rgba(255, 252, 246, 0)';
      const captionCol = '#5c6b64';
      const dividerCol = '#dde2d6';

      if (w < 60 || h < 60) return;
      ctx.fillStyle = panelBg;
      ctx.fillRect(0, 0, w, h);

      const f0Actual = Math.max(0, st.f0 || 0);
      const f0Clamped = clamp(f0Actual || 150, 40, 500);
      const lenFactor = clamp(1.0 + 0.10 * ((Math.log(f0Clamped) - Math.log(150)) / 1.45), 0.90, 1.12);
      const bandScale = 1.0 / Math.sqrt(lenFactor);

      // STRICTLY play-gated vibration: completely calm while idle/paused!
      const activeVib = Boolean(playing) && (st.voiced !== 0) && st.pr_pa > 90 && st.ra > 0.05 && f0Actual > 0;
      const flutterMod = activeVib ? (1 + 0.10 * (st.fl / 100) * Math.sin(st.t * 31.0)) : 1;
      const effPhase = activeVib ? phase : 0;
      const shimMod = activeVib ? (1 + 0.16 * (st.shim / 100) * Math.sin(effPhase * 0.5 + 1.1)) : 1;
      const vibAmp = activeVib ? Math.max(0, st.ra) * 0.115 * flutterMod * shimMod : 0;
      const dpDepth = st.dp || 0;
      const evalMemX = dphi => {
        if (!activeVib) return { low: Math.max(0, st.xb), up: Math.max(0, st.xt) };
        const ph = effPhase + dphi;
        const dpMod = dpDepth > 0.05 ? (1 - 0.38 * dpDepth * (0.5 - 0.5 * Math.cos(ph * 0.5))) : 1;
        return {
          low: Math.max(0, st.xb + vibAmp * dpMod * Math.sin(ph)),
          up: Math.max(0, st.xt + vibAmp * dpMod * Math.sin(ph - st.lag) + 0.014 * st.ps * Math.sin(2 * ph)),
        };
      };
      const mem0 = evalMemX(0);
      const xLow = mem0.low;
      const xUp = mem0.up;
      const xMinMem = Math.max(0, Math.min(xLow, xUp));
      const xRestMem = Math.max(0, 0.5 * (st.xb + st.xt));
      const caPos = Math.max(0, st.ca);
      const frameSweep = Math.min(Math.PI * 2, (Math.PI * 2 * f0Actual) / 60);

      /* ---------- TOP HALF: Superior Anatomical Laryngoscopy ---------- */
      const uiFont = canvasSansFont();
      const memLabel = t('ch06.canvas.membranous', null, '膜部 60%');
      const cartLabel = t('ch06.canvas.cartilaginous', null, '软骨部 40%');
      ctx.font = `600 9.5px ${uiFont}`;
      const maxBrkBoxW = Math.max(
        ctx.measureText(memLabel).width,
        ctx.measureText(cartLabel).width
      ) + 10;
      const rightReserve = Math.ceil(maxBrkBoxW + 18);

      const supH = Math.round(h * 0.55);
      const topSafe = 25;
      const availSupH = Math.max(58, supH - 14 - topSafe);
      const availSupW = Math.max(80, w - rightReserve - 16);
      const cxSup = Math.max(availSupW * 0.48 + 8, Math.min(w * 0.43, w - rightReserve - availSupW * 0.42));
      const cySup = topSafe + availSupH * 0.50;
      const S = Math.max(8, Math.min(availSupW / 2.24, availSupH / 1.90));
      const X = nx => cxSup + nx * S;
      const Y = ny => cySup + ny * S;

      const nyAnt = -0.50 * lenFactor;
      const nyPost = 0.50 * lenFactor;
      const Lvf = nyPost - nyAnt;
      const nyVP = nyAnt + 0.60 * Lvf;
      const nyMid = nyAnt + 0.31 * Lvf;

      const medComp = clamp(xMinMem / 0.030, 0, 1);
      const nxVP = Math.min(0.29, xMinMem * 1.34 + caPos * (0.07 + 0.54 * medComp));
      const nxPost = Math.min(0.32, nxVP * 0.78 + caPos * 1.32);
      const nxMid = clamp(0.54 * nxVP + xMinMem * 0.38, 0.0025, 0.31);
      const nxAnt = clamp(nxMid * 0.08, 0.002, 0.012);
      const wBand = 0.195 * bandScale;
      const chinkSharp = (1 - smoothstep(0.014, 0.038, nxVP)) * smoothstep(0.030, 0.056, nxPost);

      ctx.save();

      ctx.beginPath();
      ctx.moveTo(X(0), Y(-0.92));
      ctx.bezierCurveTo(X(0.32), Y(-0.92), X(0.50), Y(-0.68), X(0.76), Y(-0.46));
      ctx.bezierCurveTo(X(1.01), Y(-0.25), X(1.14), Y(-0.18), X(1.13), Y(-0.02));
      ctx.bezierCurveTo(X(1.12), Y(0.14), X(0.86), Y(0.34), X(0.71), Y(0.56));
      ctx.bezierCurveTo(X(0.60), Y(0.73), X(0.52), Y(0.89), X(0.27), Y(0.92));
      ctx.bezierCurveTo(X(0.12), Y(0.94), X(0.05), Y(0.88), X(0), Y(0.88));
      ctx.bezierCurveTo(X(-0.05), Y(0.88), X(-0.12), Y(0.94), X(-0.27), Y(0.92));
      ctx.bezierCurveTo(X(-0.52), Y(0.89), X(-0.60), Y(0.73), X(-0.71), Y(0.56));
      ctx.bezierCurveTo(X(-0.86), Y(0.34), X(-1.12), Y(0.14), X(-1.13), Y(-0.02));
      ctx.bezierCurveTo(X(-1.14), Y(-0.18), X(-1.01), Y(-0.25), X(-0.76), Y(-0.46));
      ctx.bezierCurveTo(X(-0.50), Y(-0.68), X(-0.32), Y(-0.92), X(0), Y(-0.92));
      ctx.closePath();
      const fleshGrad = ctx.createRadialGradient(X(0), Y(-0.10), S * 0.15, X(0), Y(0.05), S * 1.18);
      fleshGrad.addColorStop(0, '#f4dcd1');
      fleshGrad.addColorStop(0.65, '#eccac0');
      fleshGrad.addColorStop(1, '#e2bbb0');
      ctx.fillStyle = fleshGrad;
      ctx.fill();
      ctx.strokeStyle = '#d3a89c';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(X(-0.34), Y(-0.74));
      ctx.quadraticCurveTo(X(0), Y(-0.84), X(0.34), Y(-0.74));
      ctx.strokeStyle = 'rgba(182, 122, 110, 0.55)';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(X(-0.03), Y(0.80));
      ctx.quadraticCurveTo(X(0), Y(0.86), X(0.01), Y(0.90));
      ctx.strokeStyle = '#aa645c';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(X(-0.62), Y(-0.38));
      ctx.bezierCurveTo(X(-0.36), Y(-0.66), X(-0.18), Y(-0.72), X(0), Y(-0.69));
      ctx.bezierCurveTo(X(0.18), Y(-0.72), X(0.36), Y(-0.66), X(0.62), Y(-0.38));
      ctx.strokeStyle = '#771f26';
      ctx.lineWidth = Math.max(2.0, S * 0.028);
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(X(0), Y(-0.64));
      ctx.bezierCurveTo(X(0.24), Y(-0.67), X(0.46), Y(-0.52), X(0.72), Y(-0.32));
      ctx.bezierCurveTo(X(0.96), Y(-0.15), X(1.01), Y(-0.04), X(0.92), Y(0.14));
      ctx.bezierCurveTo(X(0.80), Y(0.34), X(0.64), Y(0.52), X(0.54), Y(0.72));
      ctx.bezierCurveTo(X(0.46), Y(0.85), X(0.22), Y(0.86), X(0), Y(0.81));
      ctx.bezierCurveTo(X(-0.22), Y(0.86), X(-0.46), Y(0.85), X(-0.54), Y(0.72));
      ctx.bezierCurveTo(X(-0.64), Y(0.52), X(-0.80), Y(0.34), X(-0.92), Y(0.14));
      ctx.bezierCurveTo(X(-1.01), Y(-0.04), X(-0.96), Y(-0.15), X(-0.72), Y(-0.32));
      ctx.bezierCurveTo(X(-0.46), Y(-0.52), X(-0.24), Y(-0.67), X(0), Y(-0.64));
      ctx.closePath();
      const rimGrad = ctx.createLinearGradient(X(0), Y(-0.68), X(0), Y(0.86));
      rimGrad.addColorStop(0, '#f5dbd0');
      rimGrad.addColorStop(0.5, '#f8e4db');
      rimGrad.addColorStop(1, '#edd0c3');
      ctx.fillStyle = rimGrad;
      ctx.fill();
      ctx.strokeStyle = '#6c1a21';
      ctx.lineWidth = Math.max(2.2, S * 0.032);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(X(-0.48), Y(-0.43));
      ctx.bezierCurveTo(X(-0.24), Y(-0.60), X(-0.10), Y(-0.56), X(0), Y(-0.55));
      ctx.bezierCurveTo(X(0.10), Y(-0.56), X(0.24), Y(-0.60), X(0.48), Y(-0.43));
      ctx.strokeStyle = '#9b504d';
      ctx.lineWidth = Math.max(1.4, S * 0.018);
      ctx.stroke();

      const traceVestibule = () => {
        ctx.beginPath();
        ctx.moveTo(X(0), Y(nyAnt - 0.01));
        ctx.bezierCurveTo(X(0.18), Y(nyAnt - 0.09), X(0.44), Y(-0.55), X(0.76), Y(-0.26));
        ctx.bezierCurveTo(X(0.95), Y(-0.08), X(0.94), Y(0.12), X(0.72), Y(0.38));
        ctx.bezierCurveTo(X(0.58), Y(0.54), X(0.46), Y(nyPost + 0.04), X(0), Y(nyPost + 0.08));
        ctx.bezierCurveTo(X(-0.46), Y(nyPost + 0.04), X(-0.58), Y(0.54), X(-0.72), Y(0.38));
        ctx.bezierCurveTo(X(-0.94), Y(0.12), X(-0.95), Y(-0.08), X(-0.76), Y(-0.26));
        ctx.bezierCurveTo(X(-0.44), Y(-0.55), X(-0.18), Y(nyAnt - 0.09), X(0), Y(nyAnt - 0.01));
        ctx.closePath();
      };

      ctx.save();
      traceVestibule();
      ctx.clip();

      ctx.fillStyle = '#b8686f';
      ctx.fillRect(X(-1.05), Y(-0.70), S * 2.1, S * 1.6);

      for (const dir of [-1, 1]) {
        const cushGrad = ctx.createRadialGradient(X(dir * 0.43), Y(-0.05), S * 0.04, X(dir * 0.48), Y(0.02), S * 0.54);
        cushGrad.addColorStop(0, '#fdebe8');
        cushGrad.addColorStop(0.38, '#f3c3c4');
        cushGrad.addColorStop(0.74, '#da8f94');
        cushGrad.addColorStop(1, 'rgba(168, 82, 90, 0)');
        ctx.fillStyle = cushGrad;
        ctx.beginPath();
        ctx.arc(X(dir * 0.46), Y(0.0), S * 0.56, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 240, 238, 0.46)';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const u0 = 0.24 + k * 0.11;
          ctx.moveTo(X(dir * u0), Y(-0.34 + k * 0.03));
          ctx.quadraticCurveTo(X(dir * (u0 + 0.07)), Y(-0.16 + k * 0.04), X(dir * (u0 + 0.11)), Y(-0.28 + k * 0.04));
        }
        ctx.fill();

        ctx.fillStyle = 'rgba(182, 92, 100, 0.32)';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const u0 = 0.26 + k * 0.10;
          ctx.moveTo(X(dir * u0), Y(0.38 - k * 0.03));
          ctx.quadraticCurveTo(X(dir * (u0 + 0.06)), Y(0.19 - k * 0.03), X(dir * (u0 + 0.10)), Y(0.33 - k * 0.04));
        }
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(X(dir * (nxAnt + wBand * 0.45)), Y(nyAnt - 0.02));
        ctx.quadraticCurveTo(X(dir * (nxMid + wBand * 1.12)), Y(nyMid), X(dir * (nxPost + wBand * 1.02)), Y(nyPost + 0.04));
        ctx.strokeStyle = 'rgba(116, 42, 50, 0.34)';
        ctx.lineWidth = Math.max(3.0, S * 0.055);
        ctx.stroke();
      }

      traceVestibule();
      ctx.strokeStyle = 'rgba(118, 34, 42, 0.65)';
      ctx.lineWidth = Math.max(3.5, S * 0.055);
      ctx.stroke();

      const traceMedialEdge = (dir, reverse = false) => {
        const xA = X(dir * nxAnt), yA = Y(nyAnt - 0.015);
        const xM = X(dir * nxMid), yM = Y(nyMid);
        const xV = X(dir * nxVP), yV = Y(nyVP);
        const xP = X(dir * nxPost), yP = Y(nyPost + 0.035);
        const c1xCurve = X(dir * (nxVP + (nxPost - nxVP) * 0.46));
        const c1xLine = X(dir * (nxVP + (nxPost - nxVP) * 0.38));
        const c1x = c1xCurve + (c1xLine - c1xCurve) * chinkSharp;
        const c1y = Y(nyVP + (nyPost - nyVP) * 0.38);
        const c2xCurve = X(dir * (nxPost + 0.010));
        const c2xLine = X(dir * (nxVP + (nxPost - nxVP) * 0.76));
        const c2x = c2xCurve + (c2xLine - c2xCurve) * chinkSharp;
        const c2y = Y(nyVP + (nyPost - nyVP) * 0.76);
        if (!reverse) {
          ctx.quadraticCurveTo(xM, yM, xV, yV);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, xP, yP);
        } else {
          ctx.bezierCurveTo(c2x, c2y, c1x, c1y, xV, yV);
          ctx.quadraticCurveTo(xM, yM, xA, yA);
        }
      };

      ctx.beginPath();
      ctx.moveTo(X(-nxAnt), Y(nyAnt - 0.015));
      traceMedialEdge(-1, false);
      ctx.lineTo(X(nxPost), Y(nyPost + 0.035));
      traceMedialEdge(1, true);
      ctx.closePath();
      const glotGrad = ctx.createLinearGradient(X(0), Y(nyAnt), X(0), Y(nyPost));
      glotGrad.addColorStop(0, '#3b4c66');
      glotGrad.addColorStop(0.36, '#223047');
      glotGrad.addColorStop(0.72, '#0d131f');
      glotGrad.addColorStop(1, '#030407');
      ctx.fillStyle = glotGrad;
      ctx.fill();

      const ringAlpha = 0.38 * smoothstep(0.03, 0.11, nxPost);
      if (ringAlpha > 0.01) {
        ctx.beginPath();
        ctx.ellipse(X(0), Y(nyPost - 0.04), S * nxPost * 0.78, S * 0.065, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(92, 62, 58, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      for (const dir of [-1, 1]) {
        const latAnt = nxAnt + wBand * 0.44;
        const latMid = nxMid * 0.74 + wBand * 0.98;
        const latVP = nxVP + wBand * 1.05;
        const latPost = nxPost + wBand * 0.90;

        const traceVocalFold = () => {
          ctx.beginPath();
          ctx.moveTo(X(dir * nxAnt), Y(nyAnt - 0.02));
          traceMedialEdge(dir, false);
          ctx.lineTo(X(dir * latPost), Y(nyPost + 0.025));
          ctx.bezierCurveTo(
            X(dir * (latVP + 0.016)), Y(nyVP + (nyPost - nyVP) * 0.48),
            X(dir * latVP), Y(nyVP - 0.04),
            X(dir * latMid), Y(nyMid)
          );
          ctx.quadraticCurveTo(
            X(dir * (latAnt + 0.045)), Y(nyAnt + 0.08),
            X(dir * latAnt), Y(nyAnt - 0.02)
          );
          ctx.closePath();
        };

        ctx.save();
        traceVocalFold();
        ctx.clip();

        const latGrad = ctx.createLinearGradient(X(dir * (nxVP + wBand)), Y(nyVP), X(dir * nxVP), Y(nyVP));
        latGrad.addColorStop(0, '#fbfcfe');
        latGrad.addColorStop(0.42, '#eef1f8');
        latGrad.addColorStop(0.75, '#cfd6e8');
        latGrad.addColorStop(1, '#b4bed8');
        ctx.fillStyle = latGrad;
        ctx.fillRect(X(-0.9), Y(nyAnt - 0.1), S * 1.8, S * (Lvf + 0.25));

        ctx.beginPath();
        ctx.moveTo(X(dir * (nxAnt + wBand * 0.28)), Y(nyAnt - 0.01));
        ctx.bezierCurveTo(
          X(dir * (nxMid * 0.85 + wBand * 0.62)), Y(nyMid),
          X(dir * (nxVP + wBand * 0.66)), Y(nyVP),
          X(dir * (nxPost + wBand * 0.60)), Y(nyPost + 0.02)
        );
        ctx.lineTo(X(dir * (nxPost + wBand * 0.86)), Y(nyPost + 0.02));
        ctx.bezierCurveTo(
          X(dir * (nxVP + wBand * 0.94)), Y(nyVP),
          X(dir * (nxMid * 0.78 + wBand * 0.90)), Y(nyMid),
          X(dir * (nxAnt + wBand * 0.40)), Y(nyAnt - 0.01)
        );
        ctx.closePath();
        const sheenGrad = ctx.createLinearGradient(X(0), Y(nyAnt), X(0), Y(nyPost));
        sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
        sheenGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.78)');
        sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
        ctx.fillStyle = sheenGrad;
        ctx.fill();

        for (const frac of [0.33, 0.60]) {
          ctx.beginPath();
          ctx.moveTo(X(dir * (nxAnt + wBand * 0.36 * frac)), Y(nyAnt));
          ctx.bezierCurveTo(
            X(dir * (nxMid * (1 - 0.24 * frac) + wBand * frac)), Y(nyMid),
            X(dir * (nxVP + wBand * frac)), Y(nyVP),
            X(dir * (nxPost + wBand * 0.86 * frac)), Y(nyPost + 0.02)
          );
          ctx.strokeStyle = frac < 0.45 ? 'rgba(122, 134, 166, 0.62)' : 'rgba(154, 165, 192, 0.45)';
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }

        const hoodGrad = ctx.createLinearGradient(X(0), Y(nyAnt - 0.02), X(0), Y(nyAnt + Lvf * 0.32));
        hoodGrad.addColorStop(0, 'rgba(66, 76, 105, 0.62)');
        hoodGrad.addColorStop(0.55, 'rgba(96, 107, 138, 0.25)');
        hoodGrad.addColorStop(1, 'rgba(96, 107, 138, 0)');
        ctx.fillStyle = hoodGrad;
        ctx.fillRect(X(-0.9), Y(nyAnt - 0.06), S * 1.8, S * Lvf * 0.42);
        ctx.restore();

        // Only draw motion-blur vibration envelope while audio is actively playing!
        if (activeVib && vibAmp > 0.003) {
          const memNx = xM => {
            const mc = clamp(xM / 0.030, 0, 1);
            const vp = Math.min(0.29, xM * 1.34 + caPos * (0.07 + 0.54 * mc));
            const mid = clamp(0.54 * vp + xM * 0.38, 0.0025, 0.31);
            return [mid, vp];
          };
          const blurScale = smoothstep(40, 110, f0Actual);
          if (blurScale > 0.02) {
            const [midLo, vpLo] = memNx(Math.max(0, xRestMem - vibAmp * 1.12));
            const [midHi, vpHi] = memNx(xRestMem + vibAmp * 1.12);
            ctx.beginPath();
            ctx.moveTo(X(dir * nxAnt), Y(nyAnt));
            ctx.quadraticCurveTo(X(dir * midHi), Y(nyMid), X(dir * vpHi), Y(nyVP));
            ctx.lineTo(X(dir * vpLo), Y(nyVP));
            ctx.quadraticCurveTo(X(dir * midLo), Y(nyMid), X(dir * nxAnt), Y(nyAnt));
            ctx.closePath();
            ctx.fillStyle = `rgba(96, 165, 250, ${(0.34 * blurScale).toFixed(3)})`;
            ctx.fill();
          }
          for (let k = 1; k <= 5; k++) {
            const mPhi = evalMemX(-(k / 5) * frameSweep);
            const [midP, vpP] = memNx(Math.max(0, Math.min(mPhi.low, mPhi.up)));
            ctx.beginPath();
            ctx.moveTo(X(dir * nxAnt), Y(nyAnt));
            ctx.quadraticCurveTo(X(dir * midP), Y(nyMid), X(dir * vpP), Y(nyVP));
            ctx.strokeStyle = `rgba(37, 99, 235, ${(0.44 * (1 - k * 0.12)).toFixed(3)})`;
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
        }

        traceVocalFold();
        ctx.strokeStyle = '#2b3242';
        ctx.lineWidth = 1.45;
        ctx.stroke();
      }

      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(X(-0.76), Y(-0.26));
      ctx.bezierCurveTo(X(-0.44), Y(-0.55), X(-0.18), Y(nyAnt - 0.09), X(0), Y(nyAnt - 0.01));
      ctx.bezierCurveTo(X(0.18), Y(nyAnt - 0.09), X(0.44), Y(-0.55), X(0.76), Y(-0.26));
      ctx.strokeStyle = '#6e1c23';
      ctx.lineWidth = Math.max(1.8, S * 0.024);
      ctx.stroke();

      const iaHalf = Math.max(0.018, nxPost * 0.90 + 0.018);
      ctx.beginPath();
      ctx.moveTo(X(-iaHalf), Y(nyPost - 0.01));
      ctx.quadraticCurveTo(X(0), Y(nyPost + 0.025), X(iaHalf), Y(nyPost - 0.01));
      ctx.bezierCurveTo(X(iaHalf * 0.58), Y(nyPost + 0.11), X(iaHalf * 0.92), Y(nyPost + 0.22), X(iaHalf * 0.76), Y(nyPost + 0.30));
      ctx.quadraticCurveTo(X(0), Y(nyPost + 0.34), X(-iaHalf * 0.76), Y(nyPost + 0.30));
      ctx.bezierCurveTo(X(-iaHalf * 0.92), Y(nyPost + 0.22), X(-iaHalf * 0.58), Y(nyPost + 0.11), X(-iaHalf), Y(nyPost - 0.01));
      ctx.closePath();
      const iaGrad = ctx.createLinearGradient(X(0), Y(nyPost), X(0), Y(nyPost + 0.33));
      iaGrad.addColorStop(0, '#bc746e');
      iaGrad.addColorStop(0.45, '#da9c93');
      iaGrad.addColorStop(1, '#c8837a');
      ctx.fillStyle = iaGrad;
      ctx.fill();
      ctx.strokeStyle = '#6e1b22';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      for (const dir of [-1, 1]) {
        const axIn = Math.max(0.006, nxPost * 0.84);
        const axOut = nxPost * 0.45 + 0.46;
        ctx.beginPath();
        ctx.moveTo(X(dir * axIn), Y(nyPost));
        ctx.bezierCurveTo(X(dir * (axIn + 0.15)), Y(nyPost - 0.045), X(dir * (axOut - 0.05)), Y(nyPost - 0.07), X(dir * (axOut + 0.06)), Y(nyPost + 0.05));
        ctx.bezierCurveTo(X(dir * (axOut + 0.08)), Y(nyPost + 0.21), X(dir * (axIn + 0.29)), Y(nyPost + 0.33), X(dir * (axIn + 0.09)), Y(nyPost + 0.30));
        ctx.bezierCurveTo(X(dir * (axIn - 0.01)), Y(nyPost + 0.24), X(dir * (axIn - 0.01)), Y(nyPost + 0.10), X(dir * axIn), Y(nyPost));
        ctx.closePath();
        const aryGrad = ctx.createRadialGradient(X(dir * (axIn + 0.18)), Y(nyPost + 0.10), S * 0.02, X(dir * (axIn + 0.20)), Y(nyPost + 0.15), S * 0.30);
        aryGrad.addColorStop(0, '#fcf0ea');
        aryGrad.addColorStop(0.50, '#f1cfc1');
        aryGrad.addColorStop(1, '#dfb0a1');
        ctx.fillStyle = aryGrad;
        ctx.fill();
        ctx.strokeStyle = '#7a2329';
        ctx.lineWidth = 1.65;
        ctx.stroke();

        ctx.save();
        ctx.translate(X(dir * (axIn + 0.18)), Y(nyPost + 0.11));
        ctx.rotate(dir * -0.36);
        ctx.beginPath();
        ctx.ellipse(0, 0, S * 0.082, S * 0.046, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.84)';
        ctx.fill();
        ctx.restore();
      }

      const spineNx = Math.max(0.52, nxVP + wBand + 0.06);
      const maxTickX = w - maxBrkBoxW - 6;
      const bx = Math.min(maxTickX - 8, X(spineNx));
      const yA = Y(nyAnt), yV = Y(nyVP), yP = Y(nyPost);
      const xTickTop = X(nxAnt + wBand * 0.42);
      const xTickMid = X(nxVP + wBand * 1.02);
      const xTickBot = X(nxPost + wBand * 0.88);
      const tickX = Math.min(maxTickX, Math.max(bx + 6, X(0.98)));

      const drawBracket = (xStart, y0, xEnd, y1, label) => {
        const ym = 0.5 * (y0 + y1);
        ctx.save();
        ctx.font = `600 9.5px ${uiFont}`;
        const tw = ctx.measureText(label).width + 9, th = 15.5;
        const boxX = Math.min(tickX, w - tw - 4);
        for (const [col, lw] of [[panelBg, 3.6], ['#27332f', 1.3]]) {
          ctx.strokeStyle = col; ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(xStart, y0); ctx.lineTo(bx, y0); ctx.lineTo(bx, y1); ctx.lineTo(xEnd, y1);
          ctx.moveTo(bx, ym); ctx.lineTo(boxX, ym);
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#27332f'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.roundRect(boxX, ym - th * 0.5, tw, th, 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1f2926'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(label, boxX + 4.5, ym + 0.5);
        ctx.restore();
      };
      drawBracket(xTickTop, yA, xTickMid, yV - 1.5, memLabel);
      drawBracket(xTickMid, yV + 1.5, xTickBot, yP, cartLabel);

      ctx.save();
      ctx.font = '600 9px VoxMono, Consolas, monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#6d28d9';
      ctx.fillText(`CA ${st.ca.toFixed(3)}`, Math.min(tickX, w - 58), Math.min(supH - 16, yP + 13));
      ctx.fillStyle = '#8a4b12';
      ctx.fillText(`F0 ${f0Actual > 0 ? Math.round(f0Actual) + 'Hz' : '0Hz'} · L×${lenFactor.toFixed(2)}`, 8, topSafe + 6);
      ctx.fillStyle = '#8c453a';
      ctx.fillText(`FL ${Math.round(st.fl)} · SHIM ${Math.round(st.shim)}`, 8, topSafe + 18);

      const gpLbl = t('ch06.canvas.glottis', null, '声门 Glottis');
      ctx.font = `600 9px ${uiFont}`;
      const gpW = ctx.measureText(gpLbl).width + 10, gpH = 15, gpX = 8, gpY = supH - 22;
      ctx.beginPath(); ctx.setLineDash([2.5, 2.5]);
      ctx.moveTo(gpX + gpW, gpY); ctx.lineTo(X(0), Y(nyVP + 0.06));
      ctx.strokeStyle = 'rgba(45, 58, 72, 0.36)'; ctx.lineWidth = 1.0; ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(45, 58, 72, 0.52)';
      ctx.beginPath(); ctx.arc(X(0), Y(nyVP + 0.06), 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'; ctx.strokeStyle = '#3b4c5e'; ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.roundRect(gpX, gpY - gpH * 0.5, gpW, gpH, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e293b'; ctx.fillText(gpLbl, gpX + 5, gpY + 0.5);
      ctx.restore();
      ctx.restore();

      // Top-right play-gated status badge
      ctx.save();
      ctx.font = `600 9.5px VoxMono, ${uiFont}`;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const badgeText = !playing
        ? t('ch06.canvas.badgeIdle', null, '待机静息 · 播放后随实录语音驱动')
        : activeVib
          ? t('ch06.canvas.badgeLive', { f0: Math.round(f0Actual) }, `实频 ${Math.round(f0Actual)} Hz · 实录语音驱动`)
          : (st.pr_pa > 90
            ? t('ch06.canvas.badgeFric', null, '清音气擦 · 无周期振动')
            : t('ch06.canvas.badgeSilent', null, '静音停顿 · 声带静息'));
      const bw = Math.min(w - 14, ctx.measureText(badgeText).width + 12);
      ctx.fillStyle = activeVib ? 'rgba(29, 78, 216, 0.11)' : 'rgba(100, 116, 139, 0.11)';
      ctx.strokeStyle = activeVib ? 'rgba(29, 78, 216, 0.44)' : 'rgba(100, 116, 139, 0.34)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(w - bw - 7, 4, bw, 17, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = activeVib ? '#1d4ed8' : '#475569';
      ctx.fillText(badgeText, w - 13, 12.5, bw - 10);
      ctx.restore();

      ctx.fillStyle = captionCol;
      ctx.font = `10px ${uiFont}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t('ch06.canvas.supCaption', null, '俯视喉镜解剖 · 前联合↑ · 膜部 60% + 软骨部 40% (CA)↓'), w * 0.5, supH - 4, w - 16);

      const divY = supH + 4;
      ctx.strokeStyle = dividerCol; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(10, divY); ctx.lineTo(w - 10, divY); ctx.stroke();

      /* ---------- BOTTOM HALF: Coronal Cover-Body + Airflow ---------- */
      const cx = w * 0.5;
      const corTop = divY + 5;
      const corBot = h - 16;
      const corH = Math.max(88, corBot - corTop);
      const R = Math.min((w - 64) * 0.44, corH * 0.51);

      const yVestTop = corTop + corH * 0.03;
      const yFalseTip = corTop + corH * 0.195;
      const yVentPocket = corTop + corH * 0.275;
      const yUp = corTop + corH * 0.435;
      const yLow = corTop + corH * 0.655;
      const yTrachBot = corTop + corH * 0.955;
      const dyFold = yLow - yUp;
      const ym = 0.5 * (yUp + yLow);

      const cmCor = R * 2.05;
      const upHalf = Math.min(R * 0.40, Math.max(0, xUp) * cmCor);
      const lowHalf = Math.min(R * 0.40, Math.max(0, xLow) * cmCor);
      const psBow = st.ps * 2.6;
      const midHalf = Math.max(0, 0.5 * (upHalf + lowHalf) + psBow);
      const covThick = Math.max(6.2, R * 0.125);
      const xOuterPad = R * 1.12;

      const buildWallSegs = dir => {
        const xVest = cx + dir * R * 0.50;
        const xFalse = cx + dir * Math.max(R * 0.25, upHalf + R * 0.15);
        const xPocket = cx + dir * R * 0.77;
        const xu = cx + dir * upHalf;
        const xl = cx + dir * lowHalf;
        const xm = cx + dir * midHalf;
        const xTrach = cx + dir * R * 0.63;
        const tmX = (xl - xu) * 0.22;
        const tmY = dyFold * 0.22;
        return [
          [xVest, yVestTop, xVest - dir * R * 0.02, yVestTop + corH * 0.075, xFalse, yFalseTip - corH * 0.065, xFalse, yFalseTip],
          [xFalse, yFalseTip, xFalse, yFalseTip + corH * 0.045, xPocket, yVentPocket - corH * 0.052, xPocket, yVentPocket],
          [xPocket, yVentPocket, xPocket, yVentPocket + corH * 0.062, xu, yUp - corH * 0.065, xu, yUp],
          [xu, yUp, xu, yUp + dyFold * 0.22, xm - tmX, ym - tmY, xm, ym],
          [xm, ym, xm + tmX, ym + tmY, xl, yLow - dyFold * 0.22, xl, yLow],
          [xl, yLow, xl, yLow + (yTrachBot - yLow) * 0.28, xTrach - dir * R * 0.03, yLow + (yTrachBot - yLow) * 0.46, xTrach, yTrachBot],
        ];
      };
      const traceSegs = (segs, moveFirst = true) => {
        if (moveFirst) ctx.moveTo(segs[0][0], segs[0][1]);
        for (const sg of segs) ctx.bezierCurveTo(sg[2], sg[3], sg[4], sg[5], sg[6], sg[7]);
      };
      const traceSegsReversed = segs => {
        for (let i = segs.length - 1; i >= 0; i--) {
          const sg = segs[i];
          ctx.bezierCurveTo(sg[4], sg[5], sg[2], sg[3], sg[0], sg[1]);
        }
      };

      const wallL = buildWallSegs(-1);
      const wallR = buildWallSegs(1);
      const traceLumenClip = () => {
        ctx.beginPath();
        traceSegs(wallL, true);
        ctx.lineTo(wallR[wallR.length - 1][6], wallR[wallR.length - 1][7]);
        traceSegsReversed(wallR);
        ctx.closePath();
      };

      const pLevel = clamp((st.pr_pa || 0) / 1600, 0, 1);
      const pActive = smoothstep(0.01, 0.06, pLevel);
      const lerp3 = (c0, c1, u) => [
        Math.round(c0[0] + (c1[0] - c0[0]) * u),
        Math.round(c0[1] + (c1[1] - c0[1]) * u),
        Math.round(c0[2] + (c1[2] - c0[2]) * u),
      ];
      const rgbMain = pLevel <= 0.5
        ? lerp3([142, 198, 238], [58, 138, 218], pLevel * 2)
        : lerp3([58, 138, 218], [26, 86, 194], (pLevel - 0.5) * 2);
      const rgbJet = lerp3([150, 206, 242], [38, 114, 214], pLevel);
      const rgbPrText = lerp3([70, 122, 168], [22, 74, 178], pLevel);
      const pCol = a => `rgba(${rgbMain[0]}, ${rgbMain[1]}, ${rgbMain[2]}, ${a.toFixed(3)})`;
      const pJetCol = a => `rgba(${rgbJet[0]}, ${rgbJet[1]}, ${rgbJet[2]}, ${a.toFixed(3)})`;

      const minCorGap = Math.min(upHalf, lowHalf);
      const gapInst = smoothstep(0.25, 5.0, minCorGap);
      const vibCarry = activeVib ? clamp(st.ra, 0, 1) * 0.45 : 0;
      const chinkLeak = smoothstep(0.012, 0.09, caPos) * 0.48;
      const jetOpen = playing ? Math.min(1, Math.max(gapInst, vibCarry, chinkLeak)) : 0;
      const flowSub = playing ? st.flowSub : 0;
      const flowJet = playing ? st.flowJet : 0;

      if (pActive > 0.01) {
        ctx.save();
        traceLumenClip();
        ctx.clip();

        // Calm resting subglottal shading always visible; active streamlines/jet ONLY while playing!
        const subGlow = ctx.createLinearGradient(cx, yTrachBot, cx, yLow - 3);
        const subScale = playing ? 1 : 0.45;
        subGlow.addColorStop(0, pCol((0.08 + 0.34 * pLevel) * pActive * subScale));
        subGlow.addColorStop(0.55, pCol((0.05 + 0.24 * pLevel) * pActive * subScale));
        subGlow.addColorStop(1, pCol((0.03 + 0.16 * pLevel) * pActive * subScale));
        ctx.fillStyle = subGlow;
        ctx.fillRect(cx - R, yLow - 5, R * 2, yTrachBot - yLow + 7);

        if (playing) {
          const stBaseAlpha = (0.14 + 0.48 * pLevel) * pActive * jetOpen;
          if (stBaseAlpha > 0.01) {
            const stGrad = ctx.createLinearGradient(cx, yTrachBot, cx, yVestTop);
            stGrad.addColorStop(0, pJetCol(0.08 * stBaseAlpha));
            stGrad.addColorStop(0.28, pJetCol(stBaseAlpha));
            stGrad.addColorStop(0.64, pJetCol(0.86 * stBaseAlpha));
            stGrad.addColorStop(1, pJetCol(0));
            ctx.strokeStyle = stGrad;
            ctx.lineCap = 'round';
            ctx.lineWidth = 0.75 + 1.15 * pLevel;
            ctx.setLineDash([4.5 + 7.5 * pLevel, 8.0 - 2.0 * pLevel]);
            ctx.lineDashOffset = -(flowJet * 26);
            for (let sn = -2; sn <= 2; sn++) {
              const sFrac = sn / 2.35;
              const sx0 = cx + sFrac * (R * 0.50);
              const sxL = cx + sFrac * Math.max(0.8, lowHalf * 0.80);
              const sxM = cx + sFrac * Math.max(0.6, midHalf * 0.78);
              const sxU = cx + sFrac * Math.max(0.8, upHalf * 0.80);
              const sxF = cx + sFrac * Math.max(upHalf * 0.9, R * 0.30);
              const sxT = cx + sFrac * (R * 0.36);
              ctx.beginPath();
              ctx.moveTo(sx0, yTrachBot);
              ctx.bezierCurveTo(sx0, yTrachBot - (yTrachBot - yLow) * 0.42, sxL, yLow + (yTrachBot - yLow) * 0.25, sxL, yLow);
              ctx.bezierCurveTo(sxL, yLow - dyFold * 0.32, sxM, ym + dyFold * 0.25, sxM, ym);
              ctx.bezierCurveTo(sxM, ym - dyFold * 0.25, sxU, yUp + dyFold * 0.32, sxU, yUp);
              ctx.bezierCurveTo(sxU, yUp - (yUp - yFalseTip) * 0.45, sxF, yFalseTip + (yUp - yFalseTip) * 0.35, sxF, yFalseTip);
              ctx.bezierCurveTo(sxF, yFalseTip - (yFalseTip - yVestTop) * 0.45, sxT, yVestTop + (yFalseTip - yVestTop) * 0.35, sxT, yVestTop);
              ctx.stroke();
            }
            ctx.setLineDash([]);
          }

          const jetBaseAlpha = (0.12 + 0.36 * pLevel) * pActive * jetOpen;
          if (jetBaseAlpha > 0.01) {
            const yPlumeTop = yUp - (yUp - yVestTop) * (0.45 + 0.55 * pLevel);
            const pGrad = ctx.createLinearGradient(cx, yUp, cx, yPlumeTop);
            pGrad.addColorStop(0, pJetCol(jetBaseAlpha));
            pGrad.addColorStop(0.55, pJetCol(0.54 * jetBaseAlpha));
            pGrad.addColorStop(1, pJetCol(0));
            const pWBot = Math.max(2.4, Math.min(R * 0.22, upHalf * 0.85 + 2.0));
            const pWTop = Math.max(6.2, pWBot * (1.85 + 0.35 * pLevel));
            ctx.fillStyle = pGrad;
            ctx.beginPath();
            ctx.moveTo(cx - pWBot, yUp + 2);
            ctx.quadraticCurveTo(cx - pWTop * 0.72, (yUp + yPlumeTop) * 0.52, cx - pWTop, yPlumeTop);
            ctx.lineTo(cx + pWTop, yPlumeTop);
            ctx.quadraticCurveTo(cx + pWTop * 0.72, (yUp + yPlumeTop) * 0.52, cx + pWBot, yUp + 2);
            ctx.closePath();
            ctx.fill();

            const chevSpan = Math.max(10, yUp - 3 - (yVestTop + 6));
            const chevHW = Math.min(R * 0.14, 6.2 + 1.8 * pLevel);
            const chevDy = 4.2 + 1.0 * pLevel;
            ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 1.0 + 1.15 * pLevel;
            const thirdGate = smoothstep(0.35, 0.72, pLevel);
            for (let k = 0; k < 3; k++) {
              const u = (k / 3 + ((flowJet * 0.62) % 1)) % 1;
              const cyChev = (yUp - 3) - u * chevSpan;
              const gate = k === 2 ? thirdGate : 1;
              const aChev = Math.sin(Math.PI * u) * (0.20 + 0.58 * pLevel) * pActive * jetOpen * gate;
              if (aChev > 0.01) {
                ctx.strokeStyle = pCol(aChev);
                ctx.beginPath();
                ctx.moveTo(cx - chevHW, cyChev + chevDy);
                ctx.quadraticCurveTo(cx, cyChev - 1.2, cx, cyChev);
                ctx.quadraticCurveTo(cx, cyChev - 1.2, cx + chevHW, cyChev + chevDy);
                ctx.stroke();
              }
            }
          }

          for (let i = 0; i < 140; i++) {
            const [rx, ry, rz] = M27_AIR_DOTS[i % M27_AIR_DOTS.length];
            const frac = i / 140;
            const densGate = smoothstep(frac - 0.14, frac + 0.08, 0.12 + 0.94 * pLevel);
            if (densGate <= 0.02) continue;
            const u = (ry + ((flowSub * 0.48) % 1)) % 1;
            const yy = yTrachBot - 2 - u * Math.max(6, yTrachBot - yLow - 2);
            const domeSpan = lowHalf + (R * 0.58 - lowHalf) * Math.pow(1 - u, 0.58);
            const xx = cx + rx * Math.max(1.5, domeSpan - 2.5);
            const a = densGate * pActive * (0.26 + 0.52 * pLevel) * (0.45 + 0.55 * Math.sin(Math.PI * clamp(u, 0.05, 0.95)));
            if (a > 0.02) {
              ctx.fillStyle = pCol(a);
              ctx.beginPath(); ctx.arc(xx, yy, 0.90 + 0.48 * pLevel + 0.32 * rz, 0, Math.PI * 2); ctx.fill();
            }
          }

          if (jetOpen * pActive > 0.01) {
            ctx.lineCap = 'round';
            for (let i = 0; i < 48; i++) {
              const [rx, ry, rz] = M27_AIR_DOTS[(i * 3 + 17) % M27_AIR_DOTS.length];
              const frac = i / 48;
              const densGate = smoothstep(frac - 0.14, frac + 0.08, 0.15 + 0.90 * pLevel);
              if (densGate <= 0.02) continue;
              const u = (ry + ((flowJet * 0.52) % 1)) % 1;
              const yy = yLow - u * Math.max(8, yLow - yVestTop - 2);
              const inGlottis = yy >= yUp && yy <= yLow;
              const tGlot = inGlottis ? (yLow - yy) / Math.max(1, dyFold) : 0;
              const spanW = inGlottis
                ? Math.max(1.5, lowHalf + (upHalf - lowHalf) * tGlot - 1.5)
                : (yy > yVentPocket ? Math.max(upHalf, R * 0.36) : R * 0.42);
              const xx = cx + rx * spanW;
              const a = densGate * (0.22 + 0.54 * pLevel) * pActive * jetOpen * Math.sin(Math.PI * u);
              if (a > 0.02) {
                const halfLen = inGlottis ? 1.4 + 3.2 * pLevel : 0.8 + 1.8 * pLevel;
                ctx.strokeStyle = pJetCol(a);
                ctx.lineWidth = 1.0 + 0.65 * pLevel + 0.25 * rz;
                ctx.beginPath(); ctx.moveTo(xx, yy + halfLen); ctx.lineTo(xx, yy - halfLen); ctx.stroke();
              }
            }
          }
        }
        ctx.restore();
      }

      for (const dir of [-1, 1]) {
        const segs = dir < 0 ? wallL : wallR;
        const xFalse = segs[0][6];
        const xu = cx + dir * upHalf;
        const xl = cx + dir * lowHalf;
        const xm = cx + dir * midHalf;
        const xTrach = cx + dir * R * 0.63;
        const xOuter = cx + dir * xOuterPad;

        ctx.save();

        ctx.beginPath();
        traceSegs(segs.slice(0, 2), true);
        ctx.lineTo(xOuter, yVentPocket); ctx.lineTo(xOuter, yVestTop); ctx.closePath();
        const falseGrad = ctx.createLinearGradient(xFalse, yFalseTip, xOuter, yFalseTip);
        falseGrad.addColorStop(0, 'rgba(240, 172, 180, 0.52)');
        falseGrad.addColorStop(0.55, 'rgba(247, 206, 211, 0.24)');
        falseGrad.addColorStop(0.95, panelBgZero);
        ctx.fillStyle = falseGrad; ctx.fill();

        ctx.beginPath();
        traceSegs(segs.slice(2), true);
        ctx.lineTo(xOuter, yTrachBot); ctx.lineTo(xOuter, yVentPocket); ctx.closePath();
        const covGrad = ctx.createLinearGradient(cx + dir * Math.min(upHalf, lowHalf), ym, xOuter, ym);
        covGrad.addColorStop(0, '#f2949e');
        covGrad.addColorStop(0.36, '#f6b5bd');
        covGrad.addColorStop(0.74, '#fadadd');
        covGrad.addColorStop(0.96, panelBgZero);
        ctx.fillStyle = covGrad; ctx.fill();

        const bu = xu + dir * covThick;
        const bm = xm + dir * covThick;
        const bl = xl + dir * covThick;
        const yB0 = yUp + covThick * 0.92;
        const yB1 = yLow + covThick * 0.18;
        const ymB = 0.5 * (yB0 + yB1);
        const bmX = (bl - bu) * 0.20;
        const bmY = (yB1 - yB0) * 0.24;

        const traceBodyCore = closeOuter => {
          ctx.beginPath();
          ctx.moveTo(xOuter, yUp + covThick * 0.42);
          ctx.bezierCurveTo(cx + dir * R * 0.72, yUp + covThick * 0.38, bu, yUp + covThick * 0.48, bu, yB0);
          ctx.bezierCurveTo(bu, yB0 + (yB1 - yB0) * 0.24, bm - bmX, ymB - bmY, bm, ymB);
          ctx.bezierCurveTo(bm + bmX, ymB + bmY, bl, yB1 - (yB1 - yB0) * 0.24, bl, yB1);
          ctx.bezierCurveTo(bl, yB1 + (yTrachBot - yB1) * 0.32, xTrach + dir * covThick * 0.95, yB1 + (yTrachBot - yB1) * 0.62, closeOuter ? xOuter : xTrach + dir * (covThick * 1.15), yTrachBot);
          if (closeOuter) ctx.closePath();
        };

        traceBodyCore(true);
        const bodyGrad = ctx.createLinearGradient(bu, ym, xOuter, ym);
        bodyGrad.addColorStop(0, '#9f4b56');
        bodyGrad.addColorStop(0.42, '#bf747d');
        bodyGrad.addColorStop(0.78, '#e5bfc3');
        bodyGrad.addColorStop(0.96, panelBgZero);
        ctx.fillStyle = bodyGrad; ctx.fill();

        traceBodyCore(false);
        const lpStrokeGrad = ctx.createLinearGradient(bu, ym, xOuter, ym);
        lpStrokeGrad.addColorStop(0, 'rgba(242, 171, 181, 0.92)');
        lpStrokeGrad.addColorStop(0.55, 'rgba(242, 171, 181, 0.52)');
        lpStrokeGrad.addColorStop(0.90, 'rgba(242, 171, 181, 0)');
        lpStrokeGrad.addColorStop(1, 'rgba(242, 171, 181, 0)');
        ctx.strokeStyle = lpStrokeGrad; ctx.lineWidth = 1.3; ctx.lineCap = 'round'; ctx.stroke();

        if (activeVib && vibAmp > 0.003) {
          for (let k = 1; k <= 5; k++) {
            const mPhi = evalMemX(-(k / 5) * frameSweep);
            const uPhi = Math.min(R * 0.40, Math.max(0, mPhi.up) * cmCor);
            const lPhi = Math.min(R * 0.40, Math.max(0, mPhi.low) * cmCor);
            const mHalfPhi = Math.max(0, 0.5 * (uPhi + lPhi) + psBow);
            const xuP = cx + dir * uPhi, xlP = cx + dir * lPhi, xmP = cx + dir * mHalfPhi;
            const tmXp = (xlP - xuP) * 0.22, tmYp = dyFold * 0.22;
            ctx.beginPath();
            ctx.moveTo(xuP, yUp);
            ctx.bezierCurveTo(xuP, yUp + dyFold * 0.22, xmP - tmXp, ym - tmYp, xmP, ym);
            ctx.bezierCurveTo(xmP + tmXp, ym + tmYp, xlP, yLow - dyFold * 0.22, xlP, yLow);
            ctx.strokeStyle = `rgba(244, 63, 94, ${(0.34 * (1 - k * 0.12)).toFixed(3)})`;
            ctx.lineWidth = 1.35; ctx.lineCap = 'round'; ctx.stroke();
          }
        }

        ctx.beginPath();
        traceSegs(segs, true);
        ctx.strokeStyle = '#bf1d50'; ctx.lineWidth = 1.85; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.stroke();

        ctx.fillStyle = '#1d63b8'; ctx.strokeStyle = panelBg; ctx.lineWidth = 1.0;
        ctx.beginPath(); ctx.arc(xu, yUp, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#15803d';
        ctx.beginPath(); ctx.arc(xl, yLow, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.font = `600 9.5px ${uiFont}`;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillStyle = captionCol; ctx.fillText(t('ch06.canvas.ventricle', null, '室带 / 喉室'), 8, yVentPocket - 2);
      ctx.fillStyle = '#b91c4b'; ctx.fillText(t('ch06.canvas.cover', null, 'Cover 黏膜层'), 8, yUp + 2);
      ctx.fillStyle = '#7f303b'; ctx.fillText(t('ch06.canvas.body', null, 'Body 声带肌'), 8, yUp + dyFold * 0.78);
      ctx.font = '600 9px VoxMono, Consolas, monospace';
      ctx.fillStyle = `rgb(${rgbPrText[0]}, ${rgbPrText[1]}, ${rgbPrText[2]})`;
      ctx.fillText(`PR ${Math.round(st.pr_pa)} Pa`, 8, yTrachBot - 11);
      ctx.fillStyle = 'rgba(148, 175, 205, 0.26)';
      ctx.beginPath(); ctx.roundRect(8, yTrachBot - 5.2, 50, 3.5, 1.75); ctx.fill();
      if (pLevel > 0.005) {
        ctx.fillStyle = pCol(0.92);
        ctx.beginPath(); ctx.roundRect(8, yTrachBot - 5.2, Math.max(2.0, 50 * pLevel), 3.5, 1.75); ctx.fill();
      }
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d63b8'; ctx.fillText(`XT ${st.xt.toFixed(3)}`, w - 8, yUp);
      ctx.fillStyle = '#15803d'; ctx.fillText(`XB ${st.xb.toFixed(3)}`, w - 8, yLow);
      ctx.fillStyle = '#7f303b'; ctx.fillText(`RA ${st.ra.toFixed(2)}`, w - 8, yLow + (yTrachBot - yLow) * 0.48);
      ctx.fillStyle = '#4b5b53'; ctx.fillText(`LAG ${st.lag.toFixed(2)}`, w - 8, yTrachBot - 6);
      ctx.restore();

      ctx.fillStyle = captionCol;
      ctx.font = `10px ${uiFont}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t('ch06.canvas.corCaption', null, '冠状面喉室 · Cover–Body 黏膜波与声门下气压'), cx, h - 7, w - 16);
    }

    // Only redraw resting frame on resize; ZERO background idle vibration rAF!
    if (glCanvas) {
      new ResizeObserver(() => {
        drawRealisticGlottisCanvas(glCanvas, glState, isVoicePlaying ? glState.phase : 0, isVoicePlaying);
      }).observe(glCanvas);
    }

    // 14 real-human VoQS samples (9 VoQS + 5 unified 春江潮水连海平 mixer tracks)
    let samples = [], curSample = null, vRaf = 0, lastVTs = 0;
    const vAudio = new Audio(); vAudio.preload = 'none';

    const voiceSymbol = (s) => t(`example.voice.${s.id}.symbol`, null, s.symbol);
    const voiceChip = (s) => t(`example.voice.${s.id}.chip`, null, s.label.replace(/\s*\[[^\]]+\]/, '').replace(/^[^·]+·\s*/, ''));
    const voiceLabel = (s) => t(`example.voice.${s.id}.label`, null, s.label);
    const voiceDesc = (s) => t(`example.voice.${s.id}.desc`, null, s.desc);

    const stopVoice = () => {
      isVoicePlaying = false;
      cancelAnimationFrame(vRaf);
      vAudio.pause();
      if (playBtn) playBtn.textContent = t('ch06.play', null, '▶ 播放实录');
      if (playhead) playhead.hidden = true;
      if (curSample) applyGlottisPreset(curSample.id);
    };
    registerAudio('voice', stopVoice);
    vAudio.addEventListener('ended', stopVoice);

    function playVoiceAt(frac = null) {
      if (!curSample) return;
      stopAllAudio('voice');
      cancelAnimationFrame(vRaf);
      vAudio.pause();

      vAudio.src = withVer(curSample.audio);
      if (frac !== null) {
        vAudio.currentTime = clamp(frac * curSample.duration, 0, Math.max(0, curSample.duration - 0.02));
      } else {
        vAudio.currentTime = 0;
      }
      isVoicePlaying = true;
      lastVTs = 0;
      const preset = GLOTTIS_PRESETS[resolveGlottisKey(curSample.id)];
      if (glTag && preset) glTag.textContent = `${preset.tag} · ${t('ch06.statusSync', null, '实频同步')}`;
      playBtn.textContent = t('ch06.pause', null, '❚❚ 暂停');
      playhead.hidden = false;

      const tick = ts => {
        if (!isVoicePlaying || vAudio.paused || !curSample) return;
        const dt = lastVTs ? Math.min(0.05, (ts - lastVTs) / 1000) : 0.01667;
        lastVTs = ts;
        const dur = vAudio.duration || curSample.duration || 1;
        playhead.style.left = `${Math.min(99.5, (vAudio.currentTime / dur) * 100)}%`;
        timeEl.textContent = `${vAudio.currentTime.toFixed(2)} / ${dur.toFixed(2)} s`;

        // Drive glottis strictly from REAL 25 Hz M33 inverted parameters unless user just dragged slider!
        if (performance.now() > userOverrideUntil) {
          applyRealGlottisFrameAt(curSample, vAudio.currentTime);
        }
        glState.t += dt;
        if (glState.voiced && glState.f0 > 0 && glState.ra > 0.05 && glState.pr_pa > 90) {
          glState.phase = (glState.phase + dt * glState.f0 * Math.PI * 2) % (Math.PI * 2000);
        }
        const pFlow = clamp((glState.pr_pa || 0) / 1600, 0, 1);
        glState.flowSub += dt * (0.25 + 1.1 * pFlow);
        glState.flowJet += dt * (0.55 + 1.9 * pFlow);
        drawRealisticGlottisCanvas(glCanvas, glState, glState.phase, true);

        if (!vAudio.ended) vRaf = requestAnimationFrame(tick);
      };

      vAudio.play().then(() => { vRaf = requestAnimationFrame(tick); }).catch(stopVoice);
    }

    function selectVoiceSample(s, play) {
      stopVoice();
      curSample = s;
      document.querySelectorAll('.voice-chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.voiceId === s.id)));
      imgEl.src = withVer(s.spectrum);
      labelEl.textContent = voiceLabel(s);
      descEl.textContent = voiceDesc(s);
      timeEl.textContent = `0.00 / ${s.duration.toFixed(2)} s`;
      applyGlottisPreset(s.id);
      if (play) playVoiceAt(0);
    }

    function refreshVoiceChipsAndStage() {
      document.querySelectorAll('.voice-chip').forEach((btn) => {
        const s = samples.find(x => x.id === btn.dataset.voiceId);
        if (!s) return;
        btn.innerHTML = `<span class="ipa">${voiceSymbol(s)}</span> ${voiceChip(s)}`;
      });
      if (curSample) {
        labelEl.textContent = voiceLabel(curSample);
        descEl.textContent = voiceDesc(curSample);
        const preset = GLOTTIS_PRESETS[resolveGlottisKey(curSample.id)];
        if (glTag && preset) {
          const statusTxt = isVoicePlaying ? t('ch06.statusSync', null, '实频同步') : t('ch06.statusIdle', null, '待机');
          glTag.textContent = `${preset.tag} · ${statusTxt}`;
        }
      }
      if (playBtn) {
        playBtn.textContent = isVoicePlaying ? t('ch06.pause', null, '❚❚ 暂停') : t('ch06.play', null, '▶ 播放实录');
      }
      syncGlottisSliders();
      drawRealisticGlottisCanvas(glCanvas, glState, isVoicePlaying ? glState.phase : 0, isVoicePlaying);
    }

    window.addEventListener('voxfigura:lang-change', refreshVoiceChipsAndStage);

    playBtn?.addEventListener('click', () => { if (isVoicePlaying && !vAudio.paused) stopVoice(); else playVoiceAt(null); });
    paper?.addEventListener('click', e => {
      const r = paper.getBoundingClientRect();
      playVoiceAt(clamp((e.clientX - r.left) / r.width, 0, 1));
    });

    if (voqsRow && mixerRow) {
      Promise.all([i18nReady(), loadJSON('media/examples/voice-lab.json')]).then(([, d]) => {
        samples = d.samples;
        const mk = s => `<button type="button" class="voice-chip" data-voice-id="${s.id}" aria-pressed="false"><span class="ipa">${voiceSymbol(s)}</span> ${voiceChip(s)}</button>`;
        voqsRow.insertAdjacentHTML('beforeend', samples.filter(s => s.group === 'voqs').map(mk).join(''));
        mixerRow.insertAdjacentHTML('beforeend', samples.filter(s => s.group === 'mixer').map(mk).join(''));
        document.querySelectorAll('.voice-chip').forEach(b => b.addEventListener('click', () => {
          const found = samples.find(x => x.id === b.dataset.voiceId);
          if (found) selectVoiceSample(found, true);
        }));
        if (samples.length) selectVoiceSample(samples[0], false);
      }).catch(() => {});
    }
  })();

  /* ==========================================================================
   * 5. CHAPTER 07: INTERACTIVE M33 9-MODEL SIGNAL-FLOW TOPOLOGY (#engine)
   * ========================================================================== */
  (() => {
    const MODEL_META = {
      prosody:   { params: '6.37 M',  size: '12.31 MiB' },
      ipa2tract: { params: '11.11 M', size: '21.35 MiB' },
      tract2vox: { params: '23.93 M', size: '45.84 MiB' },
      area:      { params: '1.51 M',  size: '2.91 MiB' },
      spk:       { params: '4.60 M',  size: '8.79 MiB' },
      vox2tract: { params: '12.04 M', size: '23.17 MiB' },
      align:     { params: '19.29 M', size: '37.07 MiB' },
      dpdf:      { params: '2.58 M',  size: '10.01 MiB' },
      swiftf0:   { params: '0.03 M',  size: '0.13 MiB' },
    };

    const nodes = [...document.querySelectorAll('.m33-node')];
    const edges = [...document.querySelectorAll('.m33-edge')];
    let selectedModelId = 'tract2vox';

    function selectModel(id) {
      const m = MODEL_META[id]; if (!m) return;
      selectedModelId = id;
      nodes.forEach(n => n.classList.toggle('is-selected', n.dataset.m33Id === id));
      document.querySelector('#m33-tag').textContent = t(`ch07.model.${id}.tag`);
      document.querySelector('#m33-name').textContent = t(`ch07.model.${id}.name`);
      document.querySelector('#m33-params').textContent = m.params;
      document.querySelector('#m33-size').textContent = m.size;
      document.querySelector('#m33-bench').textContent = t(`ch07.model.${id}.bench`);
      document.querySelector('#m33-desc').textContent = t(`ch07.model.${id}.desc`);
    }

    function applyFilter(cat) {
      document.querySelectorAll('[data-m33-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m33Filter === cat)));
      nodes.forEach(n => n.classList.toggle('is-dim', cat !== 'all' && n.dataset.cat !== cat));
      edges.forEach(e => {
        const match = cat === 'all' || e.dataset.edge === cat;
        e.classList.toggle('is-lit', cat !== 'all' && match);
        e.classList.toggle('is-dim', !match);
      });
    }

    nodes.forEach(n => n.addEventListener('click', () => selectModel(n.dataset.m33Id)));
    document.querySelectorAll('[data-m33-filter]').forEach(b => b.addEventListener('click', () => applyFilter(b.dataset.m33Filter)));
    window.addEventListener('voxfigura:lang-change', () => selectModel(selectedModelId));
    applyFilter('syn');
    i18nReady().then(() => selectModel(selectedModelId));
  })();

  /* ==========================================================================
   * 6. SCROLL REVEAL CHOREOGRAPHY
   * ========================================================================== */
  (() => {
    const els = [...document.querySelectorAll('.reveal')];
    if (!('IntersectionObserver' in window)) {
      els.forEach(el => el.classList.add('is-visible'));
      return;
    }
    const obs = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('is-visible'); obs.unobserve(e.target); }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    els.forEach(el => obs.observe(el));
  })();
})();

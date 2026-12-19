import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const OPENCC_DATA_DIR = path.join(
  REPO_ROOT,
  '.cache',
  'mc-qieyun-build',
  'upstream',
  'nk2028__opencc-data',
  'data',
);
const OUT_FILE = path.join(REPO_ROOT, 'packages', 'g2p-ts', 'src', 'zh-fold.ts');

function parseLines(fileName) {
  const fullPath = path.join(OPENCC_DATA_DIR, fileName);
  const raw = fs.readFileSync(fullPath, 'utf8');
  return raw.split(/\r?\n/u).filter((line) => line && !line.startsWith('#'));
}

function main() {
  const rawMap = new Map();
  const simpTargets = new Set();
  const sourceTier = new Map();
  const stRanksBySimp = new Map();

  const extraSimpToTrad = new Map(); // simp -> Set(trad) for secondary TS candidates & ST reverse edges
  const addExtraEdge = (simp, trad) => {
    if (!simp || !trad || simp === trad || [...simp].length !== 1 || [...trad].length !== 1) return;
    let set = extraSimpToTrad.get(simp);
    if (!set) {
      set = new Set();
      extraSimpToTrad.set(simp, set);
    }
    set.add(trad);
  };

  for (const line of parseLines('STCharacters.txt')) {
    const tabIdx = line.indexOf('\t');
    if (tabIdx <= 0) continue;
    const simp = line.slice(0, tabIdx).trim();
    const rhs = line.slice(tabIdx + 1).trim();
    if ([...simp].length !== 1) continue;
    const rankMap = stRanksBySimp.get(simp) ?? new Map();
    let idx = 0;
    for (const cand of rhs.split(/\s+/u)) {
      if ([...cand].length === 1 && cand !== simp && !rankMap.has(cand)) {
        rankMap.set(cand, idx++);
        addExtraEdge(simp, cand);
      }
    }
    if (rankMap.size > 0) stRanksBySimp.set(simp, rankMap);
  }

  for (const [tier, fileName] of ['TSCharacters.txt', 'TSCharactersExt.txt'].entries()) {
    for (const line of parseLines(fileName)) {
      const tabIdx = line.indexOf('\t');
      if (tabIdx <= 0) continue;
      const key = line.slice(0, tabIdx).trim();
      const rhs = line.slice(tabIdx + 1).trim();
      const cands = rhs.split(/\s+/u).filter((c) => [...c].length === 1);
      const firstCand = cands[0] ?? '';
      if ([...key].length !== 1 || [...firstCand].length !== 1) continue;
      simpTargets.add(firstCand);
      if (key === firstCand) {
        simpTargets.add(key);
      } else if (!rawMap.has(key)) {
        rawMap.set(key, firstCand);
        sourceTier.set(key, tier);
      }
      // Capture secondary Simplified candidates (e.g. 鹼 -> 碱 硷) so lookup fallback never drops them
      for (let i = 1; i < cands.length; i++) {
        const altSimp = cands[i];
        if (altSimp && altSimp !== key) {
          addExtraEdge(altSimp, key);
        }
      }
    }
  }

  for (const fileName of ['TWVariants.txt', 'HKVariants.txt']) {
    for (const line of parseLines(fileName)) {
      const tabIdx = line.indexOf('\t');
      if (tabIdx <= 0) continue;
      const std = line.slice(0, tabIdx).trim();
      const rhs = line.slice(tabIdx + 1).trim();
      if ([...std].length !== 1) continue;
      for (const variant of rhs.split(/\s+/u)) {
        if ([...variant].length !== 1 || variant === std) continue;
        if (!rawMap.has(variant) && !simpTargets.has(variant)) {
          rawMap.set(variant, std);
          sourceTier.set(variant, 2);
        }
      }
    }
  }

  const resolved = new Map();
  for (const [k, v] of rawMap.entries()) {
    let cur = v;
    const seen = new Set([k]);
    for (let step = 0; step < 6; step++) {
      const next = rawMap.get(cur);
      if (!next || seen.has(next)) break;
      seen.add(next);
      cur = next;
    }
    if (cur !== k) {
      resolved.set(k, cur);
    }
  }

  // Strict idempotence check
  for (const [k, v] of resolved.entries()) {
    const twice = resolved.get(v) ?? v;
    if (twice !== v) {
      throw new Error(`Non-idempotent mapping: ${k} -> ${v} -> ${twice}`);
    }
  }

  const entries = [...resolved.entries()].sort((a, b) => {
    const [tradA, simpA] = a;
    const [tradB, simpB] = b;
    const sc = simpA.codePointAt(0) - simpB.codePointAt(0);
    if (sc !== 0) return sc;
    const ranks = stRanksBySimp.get(simpA);
    const rA = ranks?.get(tradA) ?? 9999;
    const rB = ranks?.get(tradB) ?? 9999;
    if (rA !== rB) return rA - rB;
    const tA = sourceTier.get(tradA) ?? 9;
    const tB = sourceTier.get(tradB) ?? 9;
    if (tA !== tB) return tA - tB;
    return tradA.codePointAt(0) - tradB.codePointAt(0);
  });
  const tradStr = entries.map(([k]) => k).join('');
  const simpStr = entries.map(([, v]) => v).join('');

  // Collect reverse/secondary fallback pairs not already implied by resolved (trad -> simp)
  const extraPairs = [];
  for (const [simp, tradSet] of extraSimpToTrad.entries()) {
    const ranks = stRanksBySimp.get(simp);
    const ordered = [...tradSet].sort((a, b) => {
      const rA = ranks?.get(a) ?? 9999;
      const rB = ranks?.get(b) ?? 9999;
      if (rA !== rB) return rA - rB;
      return a.codePointAt(0) - b.codePointAt(0);
    });
    for (const trad of ordered) {
      if (resolved.get(trad) === simp) continue;
      extraPairs.push([simp, trad]);
    }
  }
  extraPairs.sort((a, b) => {
    const sc = a[0].codePointAt(0) - b[0].codePointAt(0);
    if (sc !== 0) return sc;
    const ranks = stRanksBySimp.get(a[0]);
    const rA = ranks?.get(a[1]) ?? 9999;
    const rB = ranks?.get(b[1]) ?? 9999;
    if (rA !== rB) return rA - rB;
    return a[1].codePointAt(0) - b[1].codePointAt(0);
  });
  const extraSimpStr = extraPairs.map(([s]) => s).join('');
  const extraTradStr = extraPairs.map(([, t]) => t).join('');

  const tsContent = `/**
 * Auto-generated by scripts/build_zh_fold_table.mjs from OpenCC data (Apache-2.0):
 * nk2028/opencc-data (STCharacters, TSCharacters, TSCharactersExt, TWVariants, HKVariants).
 * Provides idempotent Traditional/Variant Chinese -> Simplified Chinese character folding
 * and lazy bidirectional Simplified <-> Traditional fallback candidates (zero runtime network fetch).
 */

const TRAD_CHARS = ${JSON.stringify(tradStr)};
const SIMP_CHARS = ${JSON.stringify(simpStr)};
const EXTRA_SIMP_CHARS = ${JSON.stringify(extraSimpStr)};
const EXTRA_TRAD_CHARS = ${JSON.stringify(extraTradStr)};

let cachedMap: Map<string, string> | null = null;
let cachedReverseMap: Map<string, string[]> | null = null;
let cachedAltSimpMap: Map<string, string[]> | null = null;

function getFoldMap(): Map<string, string> {
  if (cachedMap) return cachedMap;
  const trads = Array.from(TRAD_CHARS);
  const simps = Array.from(SIMP_CHARS);
  const map = new Map<string, string>();
  for (let i = 0; i < trads.length; i++) {
    map.set(trads[i], simps[i]);
  }
  cachedMap = map;
  return map;
}

function getReverseMap(): Map<string, string[]> {
  if (cachedReverseMap) return cachedReverseMap;
  const trads = Array.from(TRAD_CHARS);
  const simps = Array.from(SIMP_CHARS);
  const rev = new Map<string, string[]>();
  const push = (s: string, t: string) => {
    const list = rev.get(s);
    if (list) {
      if (!list.includes(t)) list.push(t);
    } else {
      rev.set(s, [t]);
    }
  };
  for (let i = 0; i < trads.length; i++) {
    push(simps[i], trads[i]);
  }
  const exSimps = Array.from(EXTRA_SIMP_CHARS);
  const exTrads = Array.from(EXTRA_TRAD_CHARS);
  for (let i = 0; i < exSimps.length; i++) {
    push(exSimps[i], exTrads[i]);
  }
  cachedReverseMap = rev;
  return rev;
}

function getAltSimpMap(): Map<string, string[]> {
  if (cachedAltSimpMap) return cachedAltSimpMap;
  const exSimps = Array.from(EXTRA_SIMP_CHARS);
  const exTrads = Array.from(EXTRA_TRAD_CHARS);
  const map = new Map<string, string[]>();
  for (let i = 0; i < exTrads.length; i++) {
    const t = exTrads[i];
    const s = exSimps[i];
    const list = map.get(t);
    if (list) {
      if (!list.includes(s)) list.push(s);
    } else {
      map.set(t, [s]);
    }
  }
  cachedAltSimpMap = map;
  return map;
}

/** Fold Traditional and regional TW/HK variant Han characters to Simplified Chinese. */
export function foldZhTradToSimp(text: string): string {
  if (!text) return '';
  let hasNonAscii = false;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) {
      hasNonAscii = true;
      break;
    }
  }
  if (!hasNonAscii) return text;
  const map = getFoldMap();
  let changed = false;
  const out: string[] = [];
  for (const ch of text) {
    const mapped = map.get(ch);
    if (mapped !== undefined) {
      changed = true;
      out.push(mapped);
    } else {
      out.push(ch);
    }
  }
  return changed ? out.join('') : text;
}

/**
 * Return ordered Simplified <-> Traditional fallback candidates for a single Han character
 * (excluding the input character itself). Uses canonical STCharacters priority order.
 */
export function zhScriptFallbackChars(ch: string): readonly string[] {
  if (!ch || ch.charCodeAt(0) <= 0x7f) return [];
  const foldMap = getFoldMap();
  const revMap = getReverseMap();
  const altSimpMap = getAltSimpMap();
  const out: string[] = [];
  const push = (c: string | undefined) => {
    if (c && c !== ch && !out.includes(c)) out.push(c);
  };
  const simp = foldMap.get(ch);
  if (simp !== undefined && simp !== ch) {
    push(simp);
    const siblings = revMap.get(simp);
    if (siblings) {
      for (const s of siblings) push(s);
    }
  }
  const altSimps = altSimpMap.get(ch);
  if (altSimps) {
    for (const s of altSimps) push(s);
  }
  const trads = revMap.get(ch);
  if (trads) {
    for (const t of trads) push(t);
  }
  return out;
}

/**
 * Return ordered Simplified <-> Traditional fallback candidates for a Han word or character
 * (excluding the input string itself). Supports bounded alternate Traditional expansion
 * for 1-to-many Simplified -> Traditional multi-character words (e.g. 着眼点 -> 著眼點).
 */
export function zhScriptFallbackWords(word: string): readonly string[] {
  if (!word) return [];
  const chars = Array.from(word);
  if (chars.length === 1) return zhScriptFallbackChars(chars[0]);
  const revMap = getReverseMap();
  const out: string[] = [];
  const pushWord = (w: string) => {
    if (w && w !== word && !out.includes(w)) out.push(w);
  };
  const folded = foldZhTradToSimp(word);
  if (folded && folded !== word) pushWord(folded);

  // Build per-position Traditional candidates (primary first, keeping self as fallback when polysemous)
  const slotCands: string[][] = chars.map((c) => {
    const rev = revMap.get(c);
    if (!rev || !rev.length) return [c];
    const list: string[] = [];
    for (const t of rev.slice(0, 3)) {
      if (!list.includes(t)) list.push(t);
    }
    if (!list.includes(c)) list.push(c);
    return list;
  });

  // 1) Primary all-Traditional candidate
  const primTrad = slotCands.map((cands) => cands[0]).join('');
  pushWord(primTrad);

  // 2) Single-slot variants from primary Traditional & original word (bounded to 16 total)
  const MAX_CANDS = 16;
  const baseWords = [primTrad, word];
  for (const base of baseWords) {
    if (out.length >= MAX_CANDS) break;
    const baseChars = Array.from(base);
    for (let i = 0; i < baseChars.length && out.length < MAX_CANDS; i++) {
      for (const alt of slotCands[i]) {
        if (alt === baseChars[i]) continue;
        const copy = baseChars.slice();
        copy[i] = alt;
        pushWord(copy.join(''));
        if (out.length >= MAX_CANDS) break;
      }
    }
  }
  return out;
}
`;

  fs.writeFileSync(OUT_FILE, tsContent, 'utf8');
  console.log(`[zh-fold] Wrote ${entries.length} Trad->Simp + ${extraPairs.length} extra reverse mappings to ${OUT_FILE} (${Buffer.byteLength(tsContent, 'utf8')} bytes).`);

  const fold = (s) => [...s].map((c) => resolved.get(c) ?? c).join('');
  const checks = [
    ['鄭張上古', '郑张上古'],
    ['老國音', '老国音'],
    ['佳木斯話', '佳木斯话'],
    ['廣州白話', '广州白话'],
    ['蘇州閒話', '苏州闲话'],
    ['臺灣閩南語', '台湾闽南语'],
    ['爲什麼裡裏', '为什么里里'],
    ['粵語漢語英語日語韓語', '粤语汉语英语日语韩语'],
    ['嚴式寬式國際音標自動默認', '严式宽式国际音标自动默认'],
  ];
  for (const [src, exp] of checks) {
    const got = fold(src);
    if (got !== exp) {
      throw new Error(`Sample fold check failed for ${src}: got ${got}, expected ${exp}`);
    }
  }
  console.log('[zh-fold] All sample assertions passed cleanly.');
}

main();

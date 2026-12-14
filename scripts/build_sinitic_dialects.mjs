#!/usr/bin/env node
/**
 * Build offline Sinitic dialect pronunciation shards (`public/vocal-tract/assets/sinitic-dialects-v1/`)
 * and companion license/attribution files (`public/licenses/`).
 *
 * Strictly enforces single-license per `.tsv.gz` shard (GPLv3 §5 Mere Aggregation) and hard file
 * whitelists/exclusions:
 *  - ChhoeTaigi/ChhoeTaigiDatabase@b33c6a1f: ONLY #7 iTaigi (CC0-1.0) & #1 Taihoa (CC BY-SA 4.0);
 *    HARD-EXCLUDES #2/#3/#4/#5/#6 (CC BY-NC-SA / CC BY-ND).
 *  - syndict/hakka@c2fc8fd2: ONLY raw `data/meihui_char_table.tsv` & `data/meihui_forms.tsv` (CC BY-SA 4.0);
 *    HARD-EXCLUDES `dist/*.dict.yaml` (LGPL-3.0 mix).
 *  - leimaau/Nanning-Dialect-Manual@1be08c3e: ONLY the 2 single-character TSVs (MIT);
 *    HARD-EXCLUDES modern vocabulary tables.
 *  - lexibank/beidasinitic@6bb8f573: CLDF `languages.csv`, `parameters.csv`, `forms.csv` Value/Form (CC BY 4.0).
 *  - ionkaon/dictionary@525deb97: ONLY `字表.tsv` with independent Wugniu->IPA rules, stripping book refs (CC BY 4.0);
 *    HARD-EXCLUDES `詞表.tsv`.
 *  - only3km/ciklinbekin@8a8d71e8: ONLY 1929 `DFDCharacters.txt` (MIT + 1929 Global PD);
 *    HARD-EXCLUDES 2001 `CikLinBekIn.md`.
 *  - CUNY-CL/wikipron@d282e848: ONLY 10 non-Mandarin/non-Cantonese/non-Hokkien-mixed gap-fill TSVs (CC BY-SA 4.0 data).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, '.cache', 'sinitic-dialects-build');
const OUT_DIR = path.join(ROOT, 'public', 'vocal-tract', 'assets', 'sinitic-dialects-v1');
const LIC_DIR = path.join(ROOT, 'public', 'licenses');

const UPSTREAM = {
  chhoetaigi: {
    repo: 'ChhoeTaigi/ChhoeTaigiDatabase',
    commit: 'b33c6a1fcc2d11a2962e76b6055d528d11677c3b',
  },
  hakka: {
    repo: 'syndict/hakka',
    commit: 'c2fc8fd2a13c327531b85f5ed3b5f3f4111cf180',
  },
  nanning: {
    repo: 'leimaau/Nanning-Dialect-Manual',
    commit: '1be08c3eac18da37a2dcbc593c37d535b78d284b',
  },
  beida: {
    repo: 'lexibank/beidasinitic',
    commit: '6bb8f57330f3b28c126a633f2c2adc6d01d0f555',
  },
  ningbo: {
    repo: 'ionkaon/dictionary',
    commit: '525deb97b9159fd76c435cff54c2757b0db2421e',
  },
  ciklin: {
    repo: 'only3km/ciklinbekin',
    commit: '8a8d71e8ba41423c9a934dea45e87a0ef21a4935',
  },
  wikipron: {
    repo: 'CUNY-CL/wikipron',
    commit: 'd282e848a211ea31cfd730f0ced8bc8cdab9e83d',
  },
  shupin: {
    repo: 'Papnas/shupin',
    commit: 'fad8ebe464effbc12466d218b81afbce047b3b5b',
  },
  beidazihui: {
    repo: 'lexibank/beidazihui',
    commit: '816ce3fb2d0c22341764bf3023930d36b4856b5b',
  },
  liusinitic: {
    repo: 'lexibank/liusinitic',
    commit: '54f6742d9fa60315ae41b91d0d1e02f04036efb5',
  },
};

const HARD_FORBIDDEN_SUBSTRINGS = [
  'TaijitToaSutian',
  'MaryknollTaiengSutian',
  'EmbreeTaiengSutian',
  'KauiokpooTaigiSutian',
  'KamJitian',
  'CikLinBekIn.md',
  '詞表.tsv',
  'dist/',
  '現代漢語詞彙表',
  'nan_hani_hokkien',
  'csp_hani_nanning',
];

const CHAO = ['˩', '˨', '˧', '˦', '˥'];
const SUP_MAP = { '⁰': '3', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5' };
const SUB_MAP = { '₀': '3', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5' };

function digitsToChao(digits) {
  return [...digits].map((d) => CHAO[Number(d) - 1] ?? '').join('');
}

function cleanIpaString(raw) {
  return raw
    .replace(/\u25cc/gu, '')
    .replace(/g/gu, 'ɡ')
    .replace(/ᴇ/gu, 'e̞')
    .replace(/z[\u0329\u030d]/gu, 'ɿ')
    .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
    .replace(/([mnŋ])\u030d/gu, '$1\u0329')
    .replace(/ʔ̚/gu, 'ʔ')
    .normalize('NFC');
}

function assertNotForbidden(relPath) {
  for (const bad of HARD_FORBIDDEN_SUBSTRINGS) {
    if (relPath.includes(bad)) {
      throw new Error(`COMPLIANCE ABORT: forbidden upstream file requested: ${relPath} (matched ${bad})`);
    }
  }
}

async function fetchPinned(key, relPath) {
  assertNotForbidden(relPath);
  const spec = UPSTREAM[key];
  const localPath = path.join(CACHE_DIR, key, ...relPath.split('/'));
  if (fs.existsSync(localPath)) {
    return fs.readFileSync(localPath, 'utf8');
  }
  const encoded = relPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  const url = `https://raw.githubusercontent.com/${spec.repo}/${spec.commit}/${encoded}`;
  const resp = await fetch(url, { headers: { 'User-Agent': 'VoxFigura-Dialect-Builder/1.0' } });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} fetching ${url}`);
  }
  const text = await resp.text();
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, text, 'utf8');
  return text;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // skip
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

function loadOpenCcCharMaps() {
  const openccDir = path.join(ROOT, '.cache', 'mc-qieyun-build', 'upstream', 'nk2028__opencc-data', 'data');
  const t2s = new Map();
  const s2t = new Map();
  for (const fname of ['TSCharacters.txt']) {
    const p = path.join(openccDir, fname);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/u)) {
      if (!line || line.startsWith('#')) continue;
      const [trad, rhs] = line.split('\t');
      if (!trad || !rhs) continue;
      const firstSimp = rhs.trim().split(/\s+/u)[0];
      if (firstSimp && firstSimp !== trad && !t2s.has(trad)) t2s.set(trad, firstSimp);
    }
  }
  const stPath = path.join(openccDir, 'STCharacters.txt');
  if (fs.existsSync(stPath)) {
    for (const line of fs.readFileSync(stPath, 'utf8').split(/\r?\n/u)) {
      if (!line || line.startsWith('#')) continue;
      const [simp, rhs] = line.split('\t');
      if (!simp || !rhs) continue;
      const firstTrad = rhs.trim().split(/\s+/u)[0];
      if (firstTrad && firstTrad !== simp && !s2t.has(simp)) s2t.set(simp, firstTrad);
    }
  }
  return { t2s, s2t };
}

function toSimplified(text, t2s) {
  let out = '';
  let changed = false;
  for (const ch of text) {
    const simp = t2s.get(ch);
    if (simp && simp !== ch) {
      out += simp;
      changed = true;
    } else {
      out += ch;
    }
  }
  return changed ? out : '';
}

function toTraditional(text, s2t) {
  let out = '';
  let changed = false;
  for (const ch of text) {
    const trad = s2t.get(ch);
    if (trad && trad !== ch) {
      out += trad;
      changed = true;
    } else {
      out += ch;
    }
  }
  return changed ? out : '';
}

const PURE_HAN_RE = /^[\p{Script=Han}]+$/u;
function isPureHan(s) {
  return Boolean(s && PURE_HAN_RE.test(s));
}

function writeGzipShard(fileName, lines) {
  const content = lines.join('\n') + (lines.length ? '\n' : '');
  const gz = zlib.gzipSync(Buffer.from(content, 'utf8'), { level: 9, mtime: 0 });
  const outPath = path.join(OUT_DIR, fileName);
  fs.writeFileSync(outPath, gz);
  const sha256 = crypto.createHash('sha256').update(gz).digest('hex');
  return { fileName, entries: lines.length, bytes: gz.length, sha256 };
}

// ============================================================================
// 1. Taiwanese Hokkien (Tâi-lô -> IPA + Mainstream Right-Dominant Sandhi)
// ============================================================================
const TAILO_CIT_TONE = { '1': '44', '2': '53', '3': '21', '4': '32', '5': '24', '7': '33', '8': '5' };
const TAILO_SANDHI_PTK = { '1': '33', '7': '21', '3': '21', '2': '44', '5': '33', '4': '5', '8': '2' };
// Wait carefully: 3 -> 2(53), NOT 21! Fix immediately:
TAILO_SANDHI_PTK['3'] = '53';
const TAILO_SANDHI_H = { '4': '53', '8': '21' };

const TAILO_NASAL_FINALS = new Map([
  ['ann', 'ã'], ['enn', 'ẽ'], ['inn', 'ĩ'], ['onn', 'ɔ̃'], ['unn', 'ũ'],
  ['ainn', 'aĩ'], ['aunn', 'aũ'],
  ['iann', 'iã'], ['iaunn', 'iaũ'], ['ionn', 'iɔ̃'], ['iunn', 'iũ'],
  ['uann', 'uã'], ['uainn', 'uaĩ'], ['uinn', 'uĩ'],
]);

const TAILO_FINALS = new Map([
  ['a', 'a'], ['ah', 'aʔ'], ['ap', 'ap̚'], ['at', 'at̚'], ['ak', 'ak̚'],
  ['am', 'am'], ['an', 'an'], ['ang', 'aŋ'], ['ai', 'ai'], ['au', 'au'],
  ['e', 'e'], ['eh', 'eʔ'], ['ee', 'ɛ'], ['eeh', 'ɛʔ'],
  ['i', 'i'], ['ih', 'iʔ'], ['ip', 'ip̚'], ['it', 'it̚'], ['ik', 'ɪk̚'],
  ['im', 'im'], ['in', 'in'], ['ing', 'ɪŋ'], ['ir', 'ɨ'], ['er', 'ə'], ['erh', 'əʔ'],
  ['o', 'ɤ'], ['oh', 'ɤʔ'], ['oo', 'ɔ'], ['ooh', 'ɔʔ'], ['om', 'ɔm'], ['ong', 'ɔŋ'], ['ok', 'ɔk̚'],
  ['u', 'u'], ['uh', 'uʔ'], ['ui', 'ui'], ['un', 'un'], ['ut', 'ut̚'],
  ['m', 'm̩'], ['mh', 'm̩ʔ'], ['ng', 'ŋ̩'], ['ngh', 'ŋ̩ʔ'],
  ['ia', 'ia'], ['iah', 'iaʔ'], ['iap', 'iap̚'], ['iat', 'iɛt̚'], ['iak', 'iak̚'],
  ['iam', 'iam'], ['ian', 'iɛn'], ['iang', 'iaŋ'], ['iau', 'iau'], ['iauh', 'iauʔ'],
  ['io', 'io'], ['ioh', 'ioʔ'], ['iong', 'iɔŋ'], ['iok', 'iɔk̚'],
  ['iu', 'iu'], ['iuh', 'iuʔ'],
  ['ua', 'ua'], ['uah', 'uaʔ'], ['uai', 'uai'], ['uaih', 'uaiʔ'],
  ['uan', 'uan'], ['uang', 'uaŋ'], ['uat', 'uat̚'],
  ['ue', 'ue'], ['ueh', 'ueʔ'], ['uih', 'uiʔ'],
]);

function tailoSyllableToBaseIpa(rawSyl) {
  let s = rawSyl.trim().toLowerCase();
  let explicitTone = '';
  const tm = /^(.+?)([1234578])$/u.exec(s);
  if (tm) {
    s = tm[1];
    explicitTone = tm[2];
  }
  // Bare syllabic m / ng
  if (s === 'm' || s === 'mh') {
    const checkedCoda = s.endsWith('h');
    if (explicitTone) {
      if (checkedCoda && explicitTone !== '4' && explicitTone !== '8') return null;
      if (!checkedCoda && (explicitTone === '4' || explicitTone === '8')) return null;
    }
    const tone = explicitTone || (checkedCoda ? '4' : '1');
    const ipaSeg = checkedCoda ? 'm̩ʔ' : 'm̩';
    return { seg: ipaSeg, tone, hasH: checkedCoda, checkedCoda };
  }
  if (s === 'ng' || s === 'ngh') {
    const checkedCoda = s.endsWith('h');
    if (explicitTone) {
      if (checkedCoda && explicitTone !== '4' && explicitTone !== '8') return null;
      if (!checkedCoda && (explicitTone === '4' || explicitTone === '8')) return null;
    }
    const tone = explicitTone || (checkedCoda ? '4' : '1');
    const ipaSeg = checkedCoda ? 'ŋ̩ʔ' : 'ŋ̩';
    return { seg: ipaSeg, tone, hasH: checkedCoda, checkedCoda };
  }

  let initial = '';
  let rest = s;
  for (const cand of ['tsh', 'ph', 'th', 'kh', 'ng', 'ts', 'p', 'b', 'm', 't', 'l', 'n', 'k', 'g', 'h', 's', 'j']) {
    if (s.startsWith(cand) && s.length > cand.length) {
      initial = cand;
      rest = s.slice(cand.length);
      break;
    }
  }
  const hasH = rest.endsWith('h');
  let finalKey = rest;
  let extraH = '';
  if (TAILO_NASAL_FINALS.has(finalKey)) {
    finalKey = TAILO_NASAL_FINALS.get(finalKey);
  } else if (finalKey.endsWith('h') && TAILO_NASAL_FINALS.has(finalKey.slice(0, -1))) {
    finalKey = TAILO_NASAL_FINALS.get(finalKey.slice(0, -1)) + 'ʔ';
  } else if (TAILO_FINALS.has(finalKey)) {
    finalKey = TAILO_FINALS.get(finalKey);
  } else {
    return null;
  }

  let iniIpa = '';
  if (initial) {
    const pal = rest.startsWith('i');
    const iniMap = {
      p: 'p', ph: 'pʰ', b: 'b', m: 'm',
      t: 't', th: 'tʰ', l: 'l', n: 'n',
      k: 'k', kh: 'kʰ', g: 'ɡ', ng: 'ŋ', h: 'h',
      ts: pal ? 't͡ɕ' : 't͡s',
      tsh: pal ? 't͡ɕʰ' : 't͡sʰ',
      s: pal ? 'ɕ' : 's',
      j: pal ? 'd͡ʑ' : 'd͡z',
    };
    iniIpa = iniMap[initial] ?? '';
    if (!iniIpa) return null;
  }
  const seg = cleanIpaString(iniIpa + finalKey + extraH);
  const checkedCoda = /[ptk]̚$|ʔ$/u.test(seg);
  if (explicitTone) {
    if (checkedCoda && explicitTone !== '4' && explicitTone !== '8') return null;
    if (!checkedCoda && (explicitTone === '4' || explicitTone === '8')) return null;
  }
  // Unmarked `-p/-t/-k/-h` syllables in Tâi-lô / iTaigi default to tone 4 (陰入 32);
  // unmarked open/nasal syllables default to tone 1 (陰平 44).
  const tone = explicitTone || (checkedCoda ? '4' : '1');
  return { seg, tone, hasH, checkedCoda };
}

function tailoPhraseToIpa(kipRaw) {
  const clean = kipRaw
    .trim()
    .replace(/\([^)]*\)/gu, '')
    .replace(/\.+/gu, '')
    .trim();
  if (!clean) return null;

  // Split neutral-tone boundary `--` first: segments after `--` are neutral tone `21`,
  // and the syllable right before `--` preserves citation tone.
  const neutralParts = clean.split('--');
  const outSyllables = [];

  for (let pIdx = 0; pIdx < neutralParts.length; pIdx++) {
    const part = neutralParts[pIdx].trim();
    if (!part) continue;
    const isNeutralTail = pIdx > 0;
    const tokens = part.split(/[\s\-]+/u).filter(Boolean);
    const parsed = tokens.map(tailoSyllableToBaseIpa);
    if (parsed.some((p) => !p)) return null;

    for (let i = 0; i < parsed.length; i++) {
      const syl = parsed[i];
      const citDigits = TAILO_CIT_TONE[syl.tone];
      if (!citDigits) return null;
      if (isNeutralTail) {
        // Neutral tone domain drops checked `-h` glottal stop when weak, or takes `21`
        const segOut = syl.hasH ? syl.seg.replace(/ʔ$/u, '') : syl.seg;
        outSyllables.push(`${segOut}${digitsToChao('21')}`);
        continue;
      }
      const isFinalInGroup = i === parsed.length - 1;
      if (isFinalInGroup) {
        outSyllables.push(`${syl.seg}${digitsToChao(citDigits)}`);
      } else if (syl.hasH && (syl.tone === '4' || syl.tone === '8')) {
        // Synchronously drop final glottal stop `-h` (`ʔ`) when sandhi turns checked 4h/8h into smooth 53/21!
        const sandhiDigits = TAILO_SANDHI_H[syl.tone];
        const segNoGlottal = syl.seg.replace(/ʔ$/u, '');
        outSyllables.push(`${segNoGlottal}${digitsToChao(sandhiDigits)}`.replace(/ʔ/gu, ''));
      } else {
        const sandhiDigits = TAILO_SANDHI_PTK[syl.tone] ?? citDigits;
        if (sandhiDigits === citDigits) {
          outSyllables.push(`${syl.seg}${digitsToChao(citDigits)}`);
        } else {
          outSyllables.push(`${syl.seg}${digitsToChao(citDigits)}(${digitsToChao(sandhiDigits)})`);
        }
      }
    }
  }
  return outSyllables.length ? outSyllables.join(' ') : null;
}

function buildChhoeTaigiShard(csvText, wordColName, kipColName, hanLoColName, t2s) {
  const rows = parseCsvRows(csvText);
  const header = rows[0];
  const kipIdx = header.indexOf(kipColName);
  const hanIdx = header.indexOf(hanLoColName);
  const hoaIdx = header.indexOf(wordColName);
  if (kipIdx < 0 || hanIdx < 0) {
    throw new Error(`Missing expected columns ${kipColName}/${hanLoColName} in ChhoeTaigi CSV`);
  }

  const wordMap = new Map(); // hanWord -> { ipas: Set, notes: Set }
  const charCounts = new Map(); // singleChar -> Map<ipa, count>

  const addEntry = (word, ipa, note) => {
    if (!wordMap.has(word)) wordMap.set(word, { ipas: [], notes: [] });
    const rec = wordMap.get(word);
    if (!rec.ipas.includes(ipa)) rec.ipas.push(ipa);
    if (note && !rec.notes.includes(note) && rec.notes.length < 3) rec.notes.push(note);
  };

  let totalSeen = 0;
  let convertedCount = 0;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rawHan = (row[hanIdx] ?? '').trim();
    const rawKip = (row[kipIdx] ?? '').trim();
    const hoa = hoaIdx >= 0 ? (row[hoaIdx] ?? '').trim() : '';
    if (!rawHan || !rawKip || !isPureHan(rawHan)) continue;

    const variants = rawKip.split('/').map((v) => v.trim()).filter(Boolean);
    const hanChars = [...rawHan];
    for (const v of variants) {
      totalSeen++;
      const ipa = tailoPhraseToIpa(v);
      if (!ipa) continue;
      convertedCount++;
      const ipaSyls = ipa.split(' ');
      if (hanChars.length === 1 && ipaSyls.length === 1) {
        if (!charCounts.has(rawHan)) charCounts.set(rawHan, new Map());
        const m = charCounts.get(rawHan);
        m.set(ipa, (m.get(ipa) ?? 0) + 10);
      } else if (hanChars.length > 1 && ipaSyls.length === hanChars.length) {
        addEntry(rawHan, ipa, hoa ? `${v} · ${hoa}` : v);
        // Also extract underlying citation reading of each constituent char for single-char fallback index
        const kipParts = v.replace(/--/gu, '-').split(/[\s\-]+/u).filter(Boolean);
        if (kipParts.length === hanChars.length) {
          for (let k = 0; k < hanChars.length; k++) {
            const cit = tailoPhraseToIpa(kipParts[k]);
            if (!cit) continue;
            const ch = hanChars[k];
            if (!charCounts.has(ch)) charCounts.set(ch, new Map());
            const m = charCounts.get(ch);
            m.set(cit, (m.get(cit) ?? 0) + 1);
          }
        }
      }
    }
  }

  // Merge single-char index first, then multi-char words
  for (const [ch, counts] of charCounts.entries()) {
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    for (const [ipa] of sorted) {
      addEntry(ch, ipa, '单字本调');
    }
  }

  // Add Simplified Hanzi lookup aliases (preserving original headword order)
  const outLines = [];
  for (const [word, rec] of wordMap.entries()) {
    const simp = toSimplified(word, t2s);
    const simpNote = simp && simp !== word ? `简:${simp}` : '';
    const note = [...rec.notes, ...(simpNote ? [simpNote] : [])].filter(Boolean).join('；');
    outLines.push(`${word}\t${rec.ipas.join('|')}\t${note}`);
  }
  for (const [word, rec] of wordMap.entries()) {
    const simp = toSimplified(word, t2s);
    if (simp && !wordMap.has(simp)) {
      outLines.push(`${simp}\t${rec.ipas.join('|')}\t繁:${word}${rec.notes[0] ? ` · ${rec.notes[0]}` : ''}`);
    }
  }
  return { outLines, totalSeen, convertedCount, charCount: charCounts.size, wordCount: wordMap.size };
}

// ============================================================================
// 2. Meihui Hakka (`syndict/hakka` raw TSVs: char_table 6-tone vs forms 8-slot)
// ============================================================================
const HAKKA_CHAR_TONES = { '1': '44', '2': '11', '3': '31', '4': '53', '5': '2', '6': '5', '0': '3' };
const HAKKA_FORMS_TONES = { '1': '44', '2': '11', '3': '31', '5': '53', '7': '2', '8': '5', '0': '3' };

const HAKKA_INITIALS = [
  ['zh', 't͡ʃ'], ['ch', 't͡ʃʰ'], ['sh', 'ʃ'], ['ng', 'ŋ'],
  ['ny', 'ȵ'], ['nj', 'ȵ'],
  ['b', 'p'], ['p', 'pʰ'], ['m', 'm'], ['f', 'f'], ['v', 'v'],
  ['d', 't'], ['t', 'tʰ'], ['n', 'n'], ['l', 'l'],
  ['z', 't͡s'], ['c', 't͡sʰ'], ['s', 's'],
  ['g', 'k'], ['k', 'kʰ'], ['h', 'h'],
  ['j', 't͡ʃ'], ['q', 't͡ʃʰ'], ['x', 'ʃ'],
];

const HAKKA_FINALS = new Map([
  ['a', 'a'], ['e', 'e'], ['i', 'i'], ['o', 'o'], ['u', 'u'],
  ['ia', 'ia'], ['ie', 'ie'], ['io', 'io'], ['iu', 'iu'],
  ['ua', 'ua'], ['ue', 'ue'], ['ui', 'ui'], ['uo', 'uo'],
  ['ai', 'ai'], ['au', 'au'], ['ao', 'au'], ['eu', 'eu'], ['oi', 'ɔi'],
  ['iai', 'iai'], ['iau', 'iau'], ['ieu', 'ieu'], ['ioi', 'iɔi'],
  ['uai', 'uai'], ['iui', 'iui'],
  ['am', 'am'], ['em', 'em'], ['im', 'im'], ['iam', 'iam'],
  ['an', 'an'], ['en', 'en'], ['in', 'in'], ['on', 'ɔn'], ['un', 'un'],
  ['ian', 'iɛn'], ['ien', 'iɛn'], ['iun', 'iun'], ['ion', 'iɔn'],
  ['uan', 'uan'], ['uen', 'uɛn'],
  ['ang', 'aŋ'], ['ong', 'ɔŋ'], ['ung', 'uŋ'],
  ['iang', 'iaŋ'], ['iong', 'iɔŋ'], ['iung', 'iuŋ'],
  ['uang', 'uaŋ'], ['uong', 'uɔŋ'],
  ['ab', 'ap̚'], ['eb', 'ep̚'], ['ib', 'ip̚'], ['iab', 'iap̚'],
  ['ad', 'at̚'], ['ed', 'et̚'], ['id', 'it̚'], ['od', 'ɔt̚'], ['ud', 'ut̚'],
  ['iad', 'iɛt̚'], ['ied', 'iɛt̚'], ['iud', 'iut̚'], ['iod', 'iɔt̚'],
  ['uad', 'uat̚'], ['ued', 'uɛt̚'],
  ['ag', 'ak̚'], ['og', 'ɔk̚'], ['ug', 'uk̚'],
  ['iag', 'iak̚'], ['iog', 'iɔk̚'], ['iug', 'iuk̚'],
  ['uag', 'uak̚'],
]);

function hakkaSyllableToIpa(rawSyl, toneMap, stats) {
  let s = rawSyl.trim().toLowerCase();
  let toneDigit = '';
  const tm = /^(.+?)(\d)$/u.exec(s);
  if (tm) {
    s = tm[1];
    toneDigit = tm[2];
  }
  const chaoDigits = toneDigit ? toneMap[toneDigit] : '33';
  if (!chaoDigits) {
    stats.badTones[toneDigit] = (stats.badTones[toneDigit] ?? 0) + 1;
    return null;
  }
  const toneStr = digitsToChao(chaoDigits);
  if (s === 'm' || s === 'ng') {
    const base = s === 'm' ? 'm̩' : 'ŋ̩';
    return cleanIpaString(base + toneStr);
  }

  let rawIni = '';
  let ipaIni = '';
  let rest = s;
  for (const [k, v] of HAKKA_INITIALS) {
    if (s.startsWith(k) && s.length > k.length) {
      rawIni = k;
      ipaIni = v;
      rest = s.slice(k.length);
      break;
    }
  }

  // Handle `ii` and postalveolar `zh/ch/sh + i`
  let ipaFin = '';
  if (rest === 'ii') {
    ipaFin = (rawIni === 'zh' || rawIni === 'ch' || rawIni === 'sh') ? 'ʅ' : 'ɿ';
  } else if (rest === 'i' && (rawIni === 'zh' || rawIni === 'ch' || rawIni === 'sh')) {
    ipaFin = 'i';
  } else {
    ipaFin = HAKKA_FINALS.get(rest) ?? '';
  }

  if (!ipaFin) {
    stats.unmappedFinals[rest] = (stats.unmappedFinals[rest] ?? 0) + 1;
    return null;
  }
  return cleanIpaString(ipaIni + ipaFin + toneStr);
}

function buildMeihuiHakkaShard(charTsv, formsTsv, t2s) {
  const stats = { badTones: {}, unmappedFinals: {}, unmappedCount: 0, totalForms: 0, totalChars: 0 };
  const entries = new Map(); // word -> { ipas: [], grade: number, note: string }
  const gradeScore = { '甲': 4, '乙': 3, '丙': 2, '': 1 };

  const add = (word, ipa, note) => {
    if (!entries.has(word)) entries.set(word, { ipas: [], note });
    const rec = entries.get(word);
    if (!rec.ipas.includes(ipa)) rec.ipas.push(ipa);
  };

  // 1) Word-level reviewed entries (`meihui_forms.tsv` uses 8-tone slot numbering 1/2/3/5/7/8/0!)
  const formRows = formsTsv.split(/\r?\n/u).slice(1).filter(Boolean);
  const parsedForms = [];
  for (const ln of formRows) {
    const cols = ln.split('\t');
    if (cols.length < 4) continue;
    const hanzi = cols[2].trim();
    const py = cols[3].trim();
    const grade = (cols[4] ?? '').trim();
    if (!isPureHan(hanzi) || !py) continue;
    const syls = py.split(/\s+/u).filter(Boolean);
    if (syls.length !== [...hanzi].length) continue;
    stats.totalForms++;
    const ipas = syls.map((s) => hakkaSyllableToIpa(s, HAKKA_FORMS_TONES, stats));
    if (ipas.some((v) => !v)) {
      stats.unmappedCount++;
      continue;
    }
    parsedForms.push({ word: hanzi, ipa: ipas.join(' '), py, score: gradeScore[grade] ?? 1 });
  }
  parsedForms.sort((a, b) => b.score - a.score);
  for (const f of parsedForms) {
    add(f.word, f.ipa, f.py);
  }

  // 2) Single-char lexicon (`meihui_char_table.tsv` uses 6-tone numbering 1..6!)
  const charRows = charTsv.split(/\r?\n/u).slice(1).filter(Boolean);
  for (const ln of charRows) {
    const cols = ln.split('\t');
    if (cols.length < 3) continue;
    const hanzi = cols[1].trim();
    const py = cols[2].trim();
    if (!isPureHan(hanzi) || !py) continue;
    stats.totalChars++;
    const ipa = hakkaSyllableToIpa(py, HAKKA_CHAR_TONES, stats);
    if (!ipa) {
      stats.unmappedCount++;
      continue;
    }
    add(hanzi, ipa, py);
  }

  const failRate = stats.unmappedCount / Math.max(1, stats.totalForms + stats.totalChars);
  if (failRate > 0.01) {
    throw new Error(`Hakka mapping fail rate too high (${(failRate * 100).toFixed(2)}%): ${JSON.stringify(stats)}`);
  }

  const outLines = [];
  for (const [word, rec] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    const note = simp && simp !== word ? `${rec.note} · 简:${simp}` : rec.note;
    outLines.push(`${word}\t${rec.ipas.join('|')}\t${note}`);
  }
  for (const [word, rec] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    if (simp && !entries.has(simp)) {
      outLines.push(`${simp}\t${rec.ipas.join('|')}\t繁:${word} · ${rec.note}`);
    }
  }
  return { outLines, stats };
}

// ============================================================================
// 3. Nanning Baakwaa & Nanning Tingzi Bingwaa (`leimaau/Nanning-Dialect-Manual`, MIT)
// ============================================================================
function normalizeNanningIpa(rawIpa) {
  let s = rawIpa
    .trim()
    .replace(/^∅/gu, '')
    .replace(/tʃ/gu, 't͡ʃ')
    .replace(/ts/gu, 't͡s')
    .replace(/dz/gu, 'd͡z')
    .replace(/dʑ/gu, 'd͡ʑ')
    .replace(/tɕ/gu, 't͡ɕ');
  // Convert trailing tone digits `1..5` to Chao bars, adding `̚` onto final p/t/k (NOT ʔ)
  s = s.replace(/([ptk])([1-5]+)$/u, '$1̚$2');
  s = s.replace(/([1-5]+)$/u, (_, digits) => digitsToChao(digits));
  return cleanIpaString(s);
}

function buildNanningShard(tsvText, s2t) {
  const lines = tsvText.split(/\r?\n/u).filter(Boolean);
  const header = lines[0].split('\t');
  const tradIdx = header.indexOf('TRAD');
  const simpIdx = header.indexOf('SIMP');
  const ipaIdx = header.indexOf('IPA');
  const jpIdx = header.indexOf('JYUTPING');
  const noteIdx = header.indexOf('NOTE');
  const levelIdx = header.indexOf('LEVEL');
  if (tradIdx < 0 || ipaIdx < 0) throw new Error('Invalid Nanning TSV header');

  const records = new Map(); // char -> array of { ipa, jp, note, level }
  const seenKey = (ch, ipa) => `${ch}\0${ipa}`;
  const dedup = new Set();

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    const trad = (cols[tradIdx] ?? '').trim();
    const simp = (cols[simpIdx] ?? '').trim();
    const rawIpa = (cols[ipaIdx] ?? '').trim();
    const jp = jpIdx >= 0 ? (cols[jpIdx] ?? '').trim() : '';
    const note = noteIdx >= 0 ? (cols[noteIdx] ?? '').trim() : '';
    const level = levelIdx >= 0 ? (Number.parseInt(cols[levelIdx], 10) || 9) : 9;
    if (!isPureHan(trad) || !rawIpa || rawIpa.includes(' ')) continue;
    const ipa = normalizeNanningIpa(rawIpa);
    if (!ipa) continue;
    for (const ch of new Set([trad, ...(isPureHan(simp) ? [simp] : [])])) {
      if (dedup.has(seenKey(ch, ipa))) continue;
      dedup.add(seenKey(ch, ipa));
      if (!records.has(ch)) records.set(ch, []);
      records.get(ch).push({ ipa, jp, note, level, origTrad: trad });
    }
  }

  const outLines = [];
  for (const [ch, list] of records.entries()) {
    list.sort((a, b) => a.level - b.level);
    const ipas = list.map((x) => x.ipa);
    const notes = [...new Set(list.slice(0, 3).map((x) => [x.jp, x.note].filter(Boolean).join(' ')).filter(Boolean))];
    const tradRef = list[0].origTrad !== ch ? `繁:${list[0].origTrad}` : '';
    outLines.push(`${ch}\t${ipas.join('|')}\t${[tradRef, ...notes].filter(Boolean).join('；')}`);
  }
  void s2t;
  return outLines;
}

// ============================================================================
// 4. Ningbo Wu Single-Character (`ionkaon/dictionary/字表.tsv`, CC BY 4.0)
//    Independent clean-room Wugniu-to-IPA mapping (strips ALL book source IDs & notes!)
// ============================================================================
const NINGBO_TONES = {
  '1': '53', '2': '24', '3': '35', '4': '213', '5': '44', '6': '213', '7': '5', '8': '12',
};

function wugniuNingboToIpa(rawToken) {
  let s = rawToken.trim().toLowerCase().replace(/^([a-z]+)-[a-z]*([1-8])$/u, '$1$2');
  // In Ningbo citation reading, `4` merges into `6` (`213`)
  s = s.replace(/4$/u, '6');
  const tm = /^(.+?)([1-8])$/u.exec(s);
  if (!tm) return null;
  let body = tm[1];
  const tone = NINGBO_TONES[tm[2]];
  if (!tone) return null;

  // Standalone syllabic nasals / er
  if (body === 'er') return cleanIpaString('ɦəl' + digitsToChao(tone));
  for (const [pat, sylIpa] of [
    [/^mh$/u, 'ʔm̩'], [/^nh$/u, 'ʔn̩'], [/^gnh$/u, 'ʔȵ̍'], [/^nk$/u, 'ʔŋ̩'],
    [/^m$/u, 'm̩'], [/^n$/u, 'n̩'], [/^gn$/u, 'ȵ̍'], [/^ng$/u, 'ŋ̩'],
  ]) {
    if (pat.test(body)) return cleanIpaString(sylIpa + digitsToChao(tone));
  }

  // Initials (ordered longest first)
  let ini = '';
  for (const [k, v] of [
    ['tsh', 't͡sʰ'], ['ph', 'pʰ'], ['th', 'tʰ'], ['kh', 'kʰ'], ['ch', 't͡ɕʰ'],
    ['gh', 'ɦ'], ['gn', 'ȵ'], ['kn', 'ʔȵ'], ['ng', 'ŋ'], ['nk', 'ʔŋ'],
    ['mh', 'ʔm'], ['nh', 'ʔn'], ['lh', 'ʔl'], ['sh', 'ɕ'], ['zh', 'ʑ'],
    ['ts', 't͡s'], ['dz', 'd͡z'],
    ['p', 'p'], ['b', 'b'], ['m', 'm'], ['f', 'f'], ['v', 'v'],
    ['t', 't'], ['d', 'd'], ['n', 'n'], ['l', 'l'],
    ['c', 't͡ɕ'], ['j', 'd͡ʑ'], ['k', 'k'], ['g', 'ɡ'],
    ['h', 'h'], ['s', 's'], ['z', 'z'],
  ]) {
    if (body.startsWith(k) && body.length > k.length) {
      ini = v;
      body = body.slice(k.length);
      break;
    }
  }
  if (!ini) {
    if (body === 'yu') { ini = 'ɦ'; body = 'y'; }
    else if (/^yu(?=[nq])/u.test(body)) { ini = 'ɦ'; body = 'y' + body.slice(2); }
    else if (/^yo/u.test(body)) { ini = 'ɦ'; }
    else if (/^yi/u.test(body)) { ini = 'ɦ'; body = body.slice(1); }
    else if (/^y(?=[ae])/u.test(body)) { ini = 'ɦ'; body = 'i' + body.slice(1); }
    else if (body === 'wu') { ini = 'ɦ'; body = 'u'; }
    else if (/^wu(?=[nq])/u.test(body)) { ini = 'ɦ'; body = body.slice(1); }
    else if (/^w(?=[aeo])/u.test(body)) { ini = 'ɦ'; body = 'u' + body.slice(1); }
  }

  // Apical & rounded apical vowels after alveolar sibilants
  if (/^(?:s|z|t͡s|t͡sʰ|d͡z)$/u.test(ini) && body.startsWith('yu')) {
    body = 'ʮ' + body.slice(2);
  } else if (/^(?:s|z|t͡s|t͡sʰ|d͡z)$/u.test(ini) && body === 'y') {
    body = 'ɿ';
  }

  // Convert Wugniu finals independently
  let fin = body
    .replace(/^iu/u, 'y')
    .replace(/^i(?=[o])/u, 'y')
    .replace(/^(s|z|t͡sʰ?)y/u, '$1ɿ');
  // Explicit dictionary lookup + rule fallback
  const NINGBO_FINAL_MAP = new Map([
    ['a', 'a'], ['e', 'e'], ['i', 'i'], ['o', 'o'], ['u', 'u'], ['y', 'y'], ['ɿ', 'ɿ'], ['ʮ', 'ʮ'],
    ['ia', 'ia'], ['ie', 'ie'], ['io', 'io'], ['iu', 'y'], ['yo', 'yo'],
    ['ua', 'ua'], ['ue', 'ue'], ['ui', 'ui'], ['uo', 'uo'],
    ['au', 'ɔ'], ['ao', 'ɔ'], ['iau', 'iɔ'], ['iao', 'iɔ'],
    ['ae', 'ɛ'], ['iae', 'iɛ'], ['uae', 'uɛ'],
    ['ei', 'ɐɪ'], ['uei', 'uɐɪ'], ['ou', 'əu'], ['eu', 'œʏ'], ['ieu', 'iʏ'],
    ['oe', /^(?:b|t|tʰ|d|n|l)$/u.test(ini) ? 'ø' : 'ʏ'], ['ioe', 'yø'], ['ʮo', 'ʮø'],
    ['an', 'ã'], ['ian', 'iã'], ['uan', 'uã'],
    ['aon', 'ɔ̃'], ['aun', 'ɔ̃'], ['iaon', 'iɔ̃'], ['iaun', 'iɔ̃'], ['uaon', 'uɔ̃'],
    ['aen', 'ɛ̃'], ['en', 'əŋ'], ['in', 'iŋ'], ['on', 'oŋ'], ['un', 'uŋ'], ['uen', 'uəŋ'], ['yn', 'yəŋ'], ['yon', 'yoŋ'],
    ['aq', 'ɐʔ'], ['iaq', 'iɐʔ'], ['uaq', 'uɐʔ'], ['eq', 'əʔ'], ['iq', 'iɪʔ'], ['oq', 'oʔ'], ['uq', 'uʔ'], ['yq', 'yəʔ'], ['yoq', 'yoʔ'],
    ['ʮn', 'ʮø'], ['ʮq', 'ʮœʔ'], ['ʮœq', 'ʮœʔ'], ['ʮen', 'ʮəŋ'],
    ['er', 'əl'],
  ]);
  if (NINGBO_FINAL_MAP.has(body)) {
    fin = NINGBO_FINAL_MAP.get(body);
  } else {
    // Fallback compositional cleanup
    fin = fin
      .replace(/a[ou]n$/u, 'ɔ̃').replace(/a[ou]/gu, 'ɔ')
      .replace(/ae/gu, 'ɛ').replace(/ei/gu, 'ɐɪ').replace(/ou/gu, 'əu').replace(/eu/gu, 'œʏ')
      .replace(/oe/gu, /^(?:b|t|tʰ|d|n|l)$/u.test(ini) ? 'ø' : 'ʏ')
      .replace(/aq$/u, 'ɐʔ').replace(/iq$/u, 'iɪʔ').replace(/eq$/u, 'əʔ').replace(/q$/u, 'ʔ')
      .replace(/an$/u, 'ã').replace(/([iu])n$/u, '$1ŋ').replace(/en$/u, 'əŋ').replace(/on$/u, 'oŋ');
  }
  return cleanIpaString(ini + fin + digitsToChao(tone));
}

function buildNingboShard(tsvText) {
  const lines = tsvText.split(/\r?\n/u).filter(Boolean);
  // Header: 繁體 简体 晚清 兼容格式 出處（甬） ... 字頻 備註 篩選
  const header = lines[0].split('\t');
  const tradIdx = header.indexOf('繁體');
  const simpIdx = header.indexOf('简体');
  const compatIdx = header.indexOf('兼容格式');
  const freqIdx = header.indexOf('字頻');
  const filterIdx = header.indexOf('篩選');
  if (tradIdx < 0 || compatIdx < 0) throw new Error('Invalid Ningbo 字表 header');

  const charEntries = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    const filter = (cols[filterIdx] ?? '').trim();
    if (filter.includes('#')) continue; // explicitly excluded by upstream
    const trad = (cols[tradIdx] ?? '').trim();
    const simp = (cols[simpIdx] ?? '').trim();
    const compat = (cols[compatIdx] ?? '').trim();
    const freq = Number.parseFloat(cols[freqIdx] ?? '0') || 0;
    if (!isPureHan(trad) || !compat) continue;
    const ipa = wugniuNingboToIpa(compat);
    if (!ipa) continue;
    // Strip ALL source book IDs & notes (`出處`, `備註`) per legal counsel rule!
    for (const ch of new Set([trad, ...(isPureHan(simp) ? [simp] : [])])) {
      if (!charEntries.has(ch)) charEntries.set(ch, []);
      const list = charEntries.get(ch);
      if (!list.some((x) => x.ipa === ipa)) {
        list.push({ ipa, wugniu: compat.replace(/^(\w*)-(\w*)(\d)$/u, '$1$3'), freq });
      }
    }
  }
  const outLines = [];
  for (const [ch, list] of charEntries.entries()) {
    list.sort((a, b) => b.freq - a.freq);
    outLines.push(`${ch}\t${list.map((x) => x.ipa).join('|')}\t${list.map((x) => x.wugniu).slice(0, 3).join(' / ')}`);
  }
  return outLines;
}

// ============================================================================
// 5. 1929 Historical Fuzhou (`only3km/ciklinbekin/DFDCharacters.txt`, MIT + PD)
// ============================================================================
const FUZHOU_TONE_1929 = { '1': '44', '2': '31', '3': '213', '4': '23', '5': '53', '7': '242', '8': '5' };
const FUZHOU_INITIALS = [
  ['ng', 'ŋ'], ['ch', 't͡sʰ'],
  ['b', 'p'], ['p', 'pʰ'], ['m', 'm'],
  ['d', 't'], ['t', 'tʰ'], ['n', 'n'], ['l', 'l'],
  ['z', 't͡s'], ['c', 't͡sʰ'], ['s', 's'],
  ['g', 'k'], ['k', 'kʰ'], ['h', 'h'],
];
// Tight (tones 1, 2, 5, 8) vs Loose (tones 3, 4, 7) mapping aligned with Maclay & Baldwin (1929)
const FUZHOU_FINALS_TIGHT = new Map([
  ['a', 'a'], ['ai', 'ai'], ['au', 'au'], ['ang', 'aŋ'], ['ak', 'aʔ'], ['ah', 'aʔ'],
  ['e', 'ɛ'], ['eng', 'eiŋ'], ['ek', 'eiʔ'], ['eh', 'ɛʔ'], ['eu', 'ɛu'],
  ['i', 'i'], ['ing', 'iŋ'], ['ik', 'iʔ'], ['ih', 'iʔ'],
  ['ia', 'ia'], ['iang', 'iaŋ'], ['iak', 'iaʔ'], ['iah', 'iaʔ'], ['ie', 'ie'], ['ieu', 'iɛu'],
  ['io', 'io'], ['iong', 'ioŋ'], ['iok', 'ioʔ'], ['ioh', 'ioʔ'], ['iu', 'iu'],
  ['o', 'o'], ['ong', 'ouŋ'], ['ok', 'ouʔ'], ['oh', 'oʔ'], ['oi', 'ɔi'], ['oih', 'ɔiʔ'],
  ['oe', 'œ'], ['oeng', 'œyŋ'], ['oek', 'œyʔ'], ['oeh', 'œʔ'],
  ['u', 'u'], ['ung', 'uŋ'], ['uk', 'uʔ'], ['uh', 'uʔ'],
  ['ua', 'ua'], ['uai', 'uai'], ['uang', 'uaŋ'], ['uak', 'uaʔ'], ['uah', 'uaʔ'],
  ['ue', 'uɛ'], ['ui', 'ui'], ['uih', 'uiʔ'], ['uo', 'uo'], ['uong', 'uoŋ'], ['uok', 'uoʔ'], ['uoh', 'uoʔ'],
  ['y', 'y'], ['yng', 'yŋ'], ['yk', 'yʔ'], ['yh', 'yʔ'],
]);
const FUZHOU_FINALS_LOOSE = new Map([
  ['e', 'a'], ['eng', 'aiŋ'], ['ek', 'aiʔ'], ['eh', 'aʔ'],
  ['i', 'ɛi'], ['ing', 'ɛiŋ'], ['ik', 'ɛiʔ'], ['ih', 'ɛiʔ'],
  ['iu', 'ɛu'],
  ['o', 'ɔ'], ['oh', 'ɔʔ'],
  ['u', 'ou'], ['uh', 'ouʔ'], ['ui', 'ɔi'], ['uih', 'ɔiʔ'],
  ['ung', 'ouŋ'], ['uk', 'ouʔ'],
  ['y', 'œy'], ['yh', 'œyʔ'], ['yng', 'œyŋ'], ['yk', 'œyʔ'],
  ['oe', 'ɔy'], ['oeng', 'ɔyŋ'], ['oek', 'ɔyʔ'], ['oeh', 'ɔyʔ'],
]);

function fuzhou1929ToIpa(rawSyl) {
  let s = rawSyl.trim().toLowerCase();
  const tm = /^([a-z]+)([1-8])$/u.exec(s);
  if (!tm) return null;
  const bodyRaw = tm[1];
  const tone = tm[2];
  const chao = FUZHOU_TONE_1929[tone];
  if (!chao) return null;
  if (bodyRaw === 'ng') return cleanIpaString('ŋ̩' + digitsToChao(chao));

  let ini = '';
  let body = bodyRaw;
  for (const [k, v] of FUZHOU_INITIALS) {
    if (bodyRaw.startsWith(k) && bodyRaw.length > k.length) {
      ini = v;
      body = bodyRaw.slice(k.length);
      break;
    }
  }
  const isLoose = tone === '3' || tone === '4' || tone === '7';
  const fin = (isLoose ? FUZHOU_FINALS_LOOSE.get(body) : undefined) ?? FUZHOU_FINALS_TIGHT.get(body);
  if (!fin) return null;
  return cleanIpaString(ini + fin + digitsToChao(chao));
}

function buildFuzhou1929Shard(dfdText, t2s) {
  const entries = new Map();
  const unmapped = {};
  for (const rawLine of dfdText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('+') || line.startsWith('#') || !line.includes('\t')) continue;
    const parts = line.split('\t');
    const lhsChars = parts[0].trim();
    const rhs = parts[1].split('%')[0].trim(); // strip `% comment` annotations
    if (!rhs || rhs.includes('~~')) continue;
    const chars = lhsChars.split(',').map((c) => c.trim()).filter((c) => isPureHan(c) && [...c].length === 1);
    if (!chars.length) continue;

    const rons = rhs.split(',').map((x) => x.replace(/[\{\}~\s]/gu, '').trim()).filter(Boolean);
    for (const r of rons) {
      const ipa = fuzhou1929ToIpa(r);
      if (!ipa) {
        unmapped[r] = (unmapped[r] ?? 0) + 1;
        continue;
      }
      for (const ch of chars) {
        for (const form of new Set([ch, ...(toSimplified(ch, t2s) ? [toSimplified(ch, t2s)] : [])])) {
          if (!entries.has(form)) entries.set(form, []);
          const arr = entries.get(form);
          if (!arr.some((x) => x.ipa === ipa)) arr.push({ ipa, rom: r });
        }
      }
    }
  }
  const outLines = [];
  for (const [ch, list] of entries.entries()) {
    outLines.push(`${ch}\t${list.map((x) => x.ipa).join('|')}\t${list.map((x) => x.rom).slice(0, 4).join(', ')} (1929老派)`);
  }
  return { outLines, unmappedCount: Object.keys(unmapped).length };
}

// ============================================================================
// 6. Beida 18-Dialect CLDF (`lexibank/beidasinitic`, CC BY 4.0, catalogOnly)
// ============================================================================
const BEIDA_SEG_SLASH_WHITELIST = new Map([
  ['i/j', 'j'],
  ['u/w', 'w'],
  ['y/ɥ', 'ɥ'],
  ['iu/ɥ', 'ɥ'],
  ['ɪ/j', 'j'],
  ['iĩ/ĩ', 'iĩ'],
  ['ᴇ/ɛ', 'ɛ'],
  ['ɚ/ə', 'ɚ'],
  ['ŋ̍/ŋ', 'ŋ'],
  ['ŋʔ/ŋ', 'ŋ'],
  ['nʔ/n', 'n'],
  ['ɐui/ɐi', 'ɐi'],
  ['auə/au', 'au'],
  ['aĩã/ai', 'ai'],
  ['aiu/ai', 'ai'],
  ['r/o', 'o˞'],
  ['*/ə', 'ɚ'],
  ['*/a', 'a˞'],
  ['*/i', 'i˞'],
  ['*/æ̃', 'æ̃˞'],
  ['*/au', 'au˞'],
  ['*/ou', 'ou˞'],
  ['*/ɛ', 'ɛ˞'],
  ['*/ei', 'ei˞'],
  ['*/o', 'o˞'],
  ['*/ʅ', 'ʅ˞'],
  ['*/e', 'e˞'],
  ['*/u', 'u˞'],
  ['*/ɿ', 'ɿ˞'],
  ['*/ai', 'ai˞'],
  ['*/y', 'y˞'],
  ['*/ə̃', 'ə̃˞'],
  ['*/ɑ', 'ɑ˞'],
  ['*/ã', 'ã˞'],
  ['*/ɑu', 'ɑu˞'],
  ['*/ẽ', 'ẽ˞'],
  ['*/ɔ', 'ɔ˞'],
  ['*/ĩ', 'ĩ˞'],
  ['*/əu', 'əu˞'],
]);

const BEIDA_AFFRICATE_MAP = new Map([
  ['ts', 't͡s'],
  ['tsʰ', 't͡sʰ'],
  ['tɕ', 't͡ɕ'],
  ['tɕʰ', 't͡ɕʰ'],
  ['ʈʂ', 'ʈ͡ʂ'],
  ['ʈʂʰ', 'ʈ͡ʂʰ'],
  ['tʃ', 't͡ʃ'],
  ['tʃʰ', 't͡ʃʰ'],
  ['dz', 'd͡z'],
  ['dʑ', 'd͡ʑ'],
  ['ɖʐ', 'ɖ͡ʐ'],
  ['dʒ', 'd͡ʒ'],
  ['pf', 'p͡f'],
  ['pfʰ', 'p͡fʰ'],
  ['bv', 'b͡v'],
]);

const BEIDA_TONE_TOKEN_RE = /^[⁰¹²³⁴⁵]+(?:\/[⁰¹²³⁴⁵]+)?$/u;

function formatBeidaToneUnit(rawDigits) {
  if (rawDigits === '⁰') return '⁰';
  return digitsToChao([...rawDigits].map((x) => SUP_MAP[x] ?? '').join(''));
}

function convertBeidaToneToken(rawTone) {
  if (rawTone.includes('/')) {
    const [sandhiRaw, citRaw] = rawTone.split('/');
    const sandhi = formatBeidaToneUnit(sandhiRaw);
    const cit = formatBeidaToneUnit(citRaw);
    if (!cit) return sandhi;
    if (!sandhi || sandhi === cit) return cit;
    return `${cit}(${sandhi})`;
  }
  return formatBeidaToneUnit(rawTone);
}

function mapBeidaSegmentToken(tok) {
  if (tok.includes('/') || tok.includes('*')) {
    const mapped = BEIDA_SEG_SLASH_WHITELIST.get(tok);
    if (!mapped) {
      throw new Error(`Unwhitelisted Beida CLDF segment token: "${tok}"`);
    }
    return mapped;
  }
  return BEIDA_AFFRICATE_MAP.get(tok) ?? tok;
}

function convertBeidaSegments(rawSegments) {
  const chunks = rawSegments
    .split('+')
    .map((s) => s.trim().split(/\s+/u).filter(Boolean))
    .filter((arr) => arr.length > 0);
  if (!chunks.length) return '';

  // Repair 17 spurious CLDF bare-glide `+` splits (e.g. `i/j + i/j u ¹²`, `i/j + u/w i ²¹`).
  const mergedChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const cur = chunks[i];
    if (
      cur.length === 1 &&
      (cur[0] === 'i/j' || cur[0] === 'u/w' || cur[0] === 'y/ɥ') &&
      i + 1 < chunks.length
    ) {
      const next = [...chunks[i + 1]];
      if (cur[0] === 'i/j' && next[0] === 'i/j') {
        next.splice(0, 1, 'j', 'i');
      } else {
        next.unshift(mapBeidaSegmentToken(cur[0]));
      }
      mergedChunks.push(next);
      i++;
      continue;
    }
    mergedChunks.push(cur);
  }

  const syllables = [];
  for (const tokens of mergedChunks) {
    let toneStr = '';
    const segTokens = [...tokens];
    const lastTok = segTokens[segTokens.length - 1];
    if (lastTok && BEIDA_TONE_TOKEN_RE.test(lastTok)) {
      segTokens.pop();
      toneStr = convertBeidaToneToken(lastTok);
    }
    const mappedSegs = segTokens.map(mapBeidaSegmentToken);
    if (mappedSegs.length >= 2) {
      const finalSeg = mappedSegs[mappedSegs.length - 1];
      if (finalSeg === 'p' || finalSeg === 't' || finalSeg === 'k') {
        mappedSegs[mappedSegs.length - 1] = `${finalSeg}̚`;
      }
    }
    const syl = cleanIpaString(mappedSegs.join('') + toneStr);
    if (syl) syllables.push(syl);
  }
  return syllables.join(' ');
}

function buildBeida18Shard(langCsv, paramCsv, formsCsv) {
  const langs = new Map();
  const langRows = parseCsvRows(langCsv);
  const lHead = langRows[0];
  const lIdIdx = lHead.indexOf('ID');
  const lZhIdx = lHead.indexOf('ChineseName');
  const lGrpIdx = lHead.indexOf('DialectGroup');
  for (let i = 1; i < langRows.length; i++) {
    const r = langRows[i];
    langs.set(r[lIdIdx], { zh: r[lZhIdx] || r[lIdIdx], group: r[lGrpIdx] || '' });
  }

  const params = new Map();
  const paramRows = parseCsvRows(paramCsv);
  const pHead = paramRows[0];
  const pIdIdx = pHead.indexOf('ID');
  const pNameIdx = pHead.indexOf('Name');
  const pZhIdx = pHead.indexOf('Chinese');
  for (let i = 1; i < paramRows.length; i++) {
    const r = paramRows[i];
    params.set(r[pIdIdx], (pZhIdx >= 0 ? r[pZhIdx] : '') || r[pNameIdx] || r[pIdIdx]);
  }

  const formRows = parseCsvRows(formsCsv);
  const fHead = formRows[0];
  const fLangIdx = fHead.indexOf('Language_ID');
  const fParamIdx = fHead.indexOf('Parameter_ID');
  const fSegIdx = fHead.indexOf('Segments');
  const fBenziIdx = fHead.indexOf('Benzi');
  if (fSegIdx < 0) {
    throw new Error('Missing expected Segments column in Beida CLDF forms.csv');
  }

  const outLines = [];
  const seen = new Set();
  for (let i = 1; i < formRows.length; i++) {
    const r = formRows[i];
    const langId = r[fLangIdx];
    const paramId = r[fParamIdx];
    const rawSeg = (r[fSegIdx] ?? '').trim();
    const benzi = fBenziIdx >= 0 ? (r[fBenziIdx] ?? '').replace(/\s+/gu, '') : '';
    if (!langId || !rawSeg) continue;
    const langInfo = langs.get(langId) ?? { zh: langId, group: '' };
    const gloss = params.get(paramId) || paramId;
    const word = benzi || gloss;
    const ipa = convertBeidaSegments(rawSeg);
    if (!ipa) continue;
    const key = `${langInfo.zh} · ${word}`;
    if (seen.has(`${key}\t${ipa}`)) continue;
    seen.add(`${key}\t${ipa}`);
    outLines.push(`${key}\t${ipa}\t${langInfo.zh}（${langInfo.group}） · ${gloss}`);
  }
  return outLines;
}

const CHENGDU_TONE_MAP = {
  '1': '˥˥',
  '2': '˨˩',
  '3': '˥˧',
  '4': '˨˩˧',
  '0': '˧˧',
};
const CHENGDU_INITIAL_ORDER = [
  'ny', 'ng', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l',
  'z', 'c', 's', 'r', 'j', 'q', 'x', 'g', 'k', 'h', 'v',
];
const CHENGDU_INITIAL_IPA = {
  ny: 'ȵ', ng: 'ŋ', b: 'p', p: 'pʰ', m: 'm', f: 'f',
  d: 't', t: 'tʰ', n: 'n', l: 'l', z: 't͡s', c: 't͡sʰ', s: 's',
  r: 'ʐ', j: 't͡ɕ', q: 't͡ɕʰ', x: 'ɕ', g: 'k', k: 'kʰ', h: 'x', v: 'v',
};
const CHENGDU_FINAL_IPA = new Map([
  ['a', 'a'], ['o', 'o'], ['e', 'ɛ'], ['i', 'i'], ['u', 'u'], ['y', 'y'], ['v', 'y'], ['ü', 'y'], ['uu', 'y'],
  ['ai', 'ai'], ['ao', 'au'], ['ou', 'əu'], ['an', 'an'], ['en', 'ən'], ['ang', 'aŋ'], ['ong', 'oŋ'],
  ['ia', 'ia'], ['ie', 'iɛ'], ['iai', 'iai'], ['iao', 'iau'], ['io', 'yo'], ['iu', 'iəu'], ['iou', 'iəu'],
  ['ian', 'iɛn'], ['in', 'in'], ['iang', 'iaŋ'], ['iong', 'yoŋ'],
  ['ua', 'ua'], ['ue', 'uɛ'], ['ui', 'uei'], ['uei', 'uei'], ['uai', 'uai'], ['uan', 'uan'], ['un', 'uən'], ['uen', 'uən'], ['uang', 'uaŋ'],
  ['yu', 'y'], ['ye', 'yɛ'], ['ve', 'yɛ'], ['üe', 'yɛ'], ['van', 'yɛn'], ['yan', 'yɛn'], ['yuan', 'yɛn'], ['yn', 'yn'], ['yun', 'yn'], ['yua', 'yɛ'],
  ['er', 'ɚ'], ['ei', 'ei'],
]);

const SHUPIN_TRAD_OVERRIDES_ARCHAIC_SIMP = new Set(
  Array.from('兒聽強膠麼蝦後麵穀餘雲衝隻鬆醜範鬱藉緻夥曆捲鬥劃佔準術採捨裡彙薑傭'),
);

function shupinChengduTokenToIpa(rawTok) {
  let t = rawTok.replace(/◎.*$/u, '').replace(/〔[^〕]*〕/gu, '').trim();
  if (!t) return null;
  if (t === 'Ddi') t = 'le0';
  else if (t === 'Ddi1') t = 'le1';
  else if (t === 'Dqu4') t = 'qie4';
  else if (t === 'Dlu5') t = 'liu2';
  else if (t === 'Xxuu5') t = 'so2';
  const normTok = t.replace(/^[A-Z]+/u, '');
  t = normTok;
  if (!t) return null;

  t = t
    .replace(/^([jqx])u5$/u, '$1io5')
    .replace(/^yu5$/u, 'yo5')
    .replace(/eo([1-5])$/u, 'o$1')
    .replace(/5$/u, '2')
    .replace(/^([zcs])h/u, '$1')
    .replace(/^zyi/u, 'ji')
    .replace(/^cyi/u, 'qi')
    .replace(/^syi/u, 'xi')
    .replace(/^zi([a-z]+)/u, 'ji$1')
    .replace(/^ci([a-z]+)/u, 'qi$1')
    .replace(/^si([a-z]+)/u, 'xi$1')
    .replace(/^zv/u, 'ju')
    .replace(/^cv/u, 'qu')
    .replace(/^sv/u, 'xu')
    .replace(/^hu([1-5])$/u, 'fu$1');

  const tm = /^([a-zü]+)([0-4])$/u.exec(t);
  if (!tm) return null;
  const [, body, toneKey] = tm;
  const toneBar = CHENGDU_TONE_MAP[toneKey];
  if (!toneBar) return null;

  let syl = '';
  if (body === 'er') {
    syl = 'ɚ';
  } else if (body === 'ng') {
    syl = 'ŋ̩';
  } else if (body === 'n' || body === 'm') {
    syl = `${body}\u0329`;
  } else if (body.startsWith('w')) {
    const rest = body.slice(1);
    const fin = rest === 'u' ? 'u' : (rest === 'ong' ? 'oŋ' : CHENGDU_FINAL_IPA.get(`u${rest}`) ?? CHENGDU_FINAL_IPA.get(rest));
    if (!fin) return null;
    syl = fin;
  } else if (body.startsWith('y')) {
    const rest = body.slice(1);
    const fin =
      rest === 'u' ? 'y'
      : rest === 'e' ? 'iɛ'
      : rest === 'ue' ? 'yɛ'
      : rest === 'uan' ? 'yɛn'
      : rest === 'un' ? 'yn'
      : rest === 'ong' ? 'yoŋ'
      : rest === 'o' ? 'yo'
      : rest === 'i' ? 'i'
      : CHENGDU_FINAL_IPA.get(`i${rest}`) ?? CHENGDU_FINAL_IPA.get(rest);
    if (!fin) return null;
    syl = fin;
  } else {
    let iniKey = '';
    let finKey = body;
    for (const cand of CHENGDU_INITIAL_ORDER) {
      if (body.startsWith(cand)) {
        iniKey = cand;
        finKey = body.slice(cand.length);
        break;
      }
    }
    const iniIpa = iniKey ? CHENGDU_INITIAL_IPA[iniKey] : '';
    if ((iniKey === 'j' || iniKey === 'q' || iniKey === 'x') && finKey.startsWith('u')) {
      finKey = `y${finKey.slice(1)}`;
    }
    let finIpa = '';
    if (finKey === '' && iniKey === 'ng') return { ipa: cleanIpaString(`ŋ̩${toneBar}`), normTok };
    if (finKey === '' && (iniKey === 'm' || iniKey === 'n')) return { ipa: cleanIpaString(`${iniKey}\u0329${toneBar}`), normTok };
    if (finKey === 'i' && (iniKey === 'z' || iniKey === 'c' || iniKey === 's')) {
      finIpa = 'ɿ';
    } else if (finKey === 'i' && iniKey === 'r') {
      finIpa = 'ʅ';
    } else {
      finIpa = CHENGDU_FINAL_IPA.get(finKey) ?? '';
    }
    if (!finIpa) return null;
    syl = `${iniIpa}${finIpa}`;
  }
  const cleaned = cleanIpaString(`${syl}${toneBar}`);
  return cleaned ? { ipa: cleaned, normTok } : null;
}

function parseShupinWeight(rawCol2, rawTokens) {
  const s = (rawCol2 ?? '').trim();
  let baseWeight = 100;
  if (s !== '') {
    if (s.endsWith('%')) {
      const pct = Number.parseFloat(s);
      baseWeight = Number.isFinite(pct) ? pct : 10;
    } else {
      const num = Number.parseFloat(s);
      if (!Number.isFinite(num)) {
        baseWeight = 10;
      } else if (num >= 20) {
        baseWeight = num;
      } else if (num > 0) {
        baseWeight = 10; // explicit rare/secondary tier e.g. `2`
      } else {
        baseWeight = 0;
      }
    }
  }
  const hasVariantPrefix = rawTokens.some((tok) => /^[RXC]/u.test(tok));
  return hasVariantPrefix ? baseWeight - 60 : baseWeight;
}

function buildChengduShupinShard(dictYamlText, t2s) {
  const lines = dictYamlText.split(/\r?\n/u);
  const entries = new Map();
  let inBody = false;
  let totalRows = 0;
  let unmappedCount = 0;
  for (const rawLine of lines) {
    if (rawLine.trim() === '...') {
      inBody = true;
      continue;
    }
    if (!inBody || !rawLine.trim() || rawLine.trimStart().startsWith('#')) {
      continue;
    }
    const cols = rawLine.split('\t');
    if (cols.length < 2) continue;
    const word = cols[0].trim();
    const rawCode = cols[1].trim();
    if (!isPureHan(word) || !rawCode) continue;
    const rawTokens = rawCode.split(/\s+/u).filter(Boolean);
    if (!rawTokens.length) continue;
    totalRows++;
    const syls = [];
    const normTokens = [];
    let ok = true;
    for (const tok of rawTokens) {
      const parsed = shupinChengduTokenToIpa(tok);
      if (!parsed) {
        ok = false;
        break;
      }
      syls.push(parsed.ipa);
      normTokens.push(parsed.normTok);
    }
    if (!ok || !syls.length) {
      unmappedCount++;
      continue;
    }
    const ipaJoined = syls.join(' ');
    const weight = parseShupinWeight(cols[2], rawTokens);
    const isColloquialR = rawTokens.some((tok) => tok.startsWith('R'));
    const rawNote = normTokens.join(' ') + (isColloquialR ? ' (口语异读)' : '');
    if (!entries.has(word)) entries.set(word, []);
    const list = entries.get(word);
    const existing = list.find((x) => x.ipa === ipaJoined);
    if (!existing) {
      list.push({ ipa: ipaJoined, note: rawNote, weight });
    } else if (weight > existing.weight) {
      existing.weight = weight;
      existing.note = rawNote;
    }
  }
  const failRate = unmappedCount / Math.max(1, totalRows);
  if (failRate > 0.02) {
    throw new Error(`Chengdu Shupin unmapped rate too high (${(failRate * 100).toFixed(2)}%): ${unmappedCount}/${totalRows}`);
  }
  for (const list of entries.values()) {
    list.sort((a, b) => b.weight - a.weight);
  }
  // Prepend modern Traditional primary readings into archaic Simplified homoglyph entries (e.g. 兒->儿, 聽->听)
  for (const [word, tradList] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    if (!simp || simp === word || !entries.has(simp) || !SHUPIN_TRAD_OVERRIDES_ARCHAIC_SIMP.has(word)) {
      continue;
    }
    const simpList = entries.get(simp);
    const taggedSimp = simpList
      .filter((s) => !tradList.some((t) => t.ipa === s.ipa))
      .map((s) => ({ ...s, note: s.note.includes('古字原读') ? s.note : `${s.note} · 古字原读` }));
    const merged = tradList.map((t) => ({ ...t })).concat(taggedSimp);
    entries.set(simp, merged);
  }
  const outLines = [];
  for (const [word, list] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    const baseNote = list.map((x) => x.note).slice(0, 3).join(' / ');
    const note = simp && simp !== word ? `${baseNote} · 简:${simp}` : baseNote;
    outLines.push(`${word}\t${list.map((x) => x.ipa).join('|')}\t${note}`);
  }
  for (const [word, list] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    if (simp && !entries.has(simp)) {
      const baseNote = list.map((x) => x.note).slice(0, 3).join(' / ');
      outLines.push(`${simp}\t${list.map((x) => x.ipa).join('|')}\t繁:${word} · ${baseNote}`);
    }
  }
  return { outLines, totalRows, unmappedCount };
}

function convertCldfZihuiSegments(rawSegments, zihuiMode) {
  const chunks = rawSegments
    .split('+')
    .map((s) => s.trim().split(/\s+/u).filter(Boolean))
    .filter((arr) => arr.length > 0);
  if (!chunks.length) return '';

  const mergedChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const cur = chunks[i];
    if (
      cur.length === 1 &&
      (cur[0] === 'i/j' || cur[0] === 'u/w' || cur[0] === 'y/ɥ') &&
      i + 1 < chunks.length
    ) {
      const next = [...chunks[i + 1]];
      if (cur[0] === 'i/j' && next[0] === 'i/j') {
        next.splice(0, 1, 'j', 'i');
      } else {
        next.unshift(mapBeidaSegmentToken(cur[0]));
      }
      mergedChunks.push(next);
      i++;
      continue;
    }
    mergedChunks.push(cur);
  }

  const syllables = [];
  for (const tokens of mergedChunks) {
    let toneStr = '';
    const segTokens = [...tokens];
    const lastTok = segTokens[segTokens.length - 1];
    if (lastTok && zihuiMode && /^[PQRS⁰¹²³⁴⁵]+\/[⁰¹²³⁴⁵]+$/u.test(lastTok)) {
      segTokens.pop();
      const [leftTone, rightTone] = lastTok.split('/');
      const chosen = rightTone.length === 1 && leftTone.length >= 2 ? rightTone : leftTone;
      toneStr = formatBeidaToneUnit(chosen);
    } else if (lastTok && BEIDA_TONE_TOKEN_RE.test(lastTok)) {
      segTokens.pop();
      if (zihuiMode && lastTok.includes('/')) {
        const [leftTone, rightTone] = lastTok.split('/');
        const chosen = rightTone.length === 1 && leftTone.length >= 2 ? rightTone : leftTone;
        toneStr = formatBeidaToneUnit(chosen);
      } else {
        toneStr = convertBeidaToneToken(lastTok);
      }
    }
    const mappedSegs = segTokens.map(mapBeidaSegmentToken);
    if (mappedSegs.length >= 2) {
      const finalSeg = mappedSegs[mappedSegs.length - 1];
      if (finalSeg === 'p' || finalSeg === 't' || finalSeg === 'k') {
        mappedSegs[mappedSegs.length - 1] = `${finalSeg}̚`;
      }
    }
    const syl = cleanIpaString(mappedSegs.join('') + toneStr);
    if (syl) syllables.push(syl);
  }
  return syllables.join(' ');
}

function buildBeidaZihuiShard(langCsv, paramCsv, formsCsv, t2s) {
  const langs = new Map();
  const langRows = parseCsvRows(langCsv);
  const lHead = langRows[0];
  const lIdIdx = lHead.indexOf('ID');
  const lZhIdx = lHead.indexOf('ChineseName');
  const lGrpIdx = lHead.indexOf('DialectGroup');
  for (let i = 1; i < langRows.length; i++) {
    const r = langRows[i];
    langs.set(r[lIdIdx], { zh: r[lZhIdx] || r[lIdIdx], group: r[lGrpIdx] || '' });
  }
  const params = new Map();
  const paramRows = parseCsvRows(paramCsv);
  const pHead = paramRows[0];
  const pIdIdx = pHead.indexOf('ID');
  const pZhIdx = pHead.indexOf('Chinese');
  const pNameIdx = pHead.indexOf('Name');
  for (let i = 1; i < paramRows.length; i++) {
    const r = paramRows[i];
    params.set(r[pIdIdx], (pZhIdx >= 0 ? r[pZhIdx] : '') || r[pNameIdx] || r[pIdIdx]);
  }
  const formRows = parseCsvRows(formsCsv);
  const fHead = formRows[0];
  const fLangIdx = fHead.indexOf('Language_ID');
  const fParamIdx = fHead.indexOf('Parameter_ID');
  const fSegIdx = fHead.indexOf('Segments');
  const outLines = [];
  const seen = new Set();
  for (let i = 1; i < formRows.length; i++) {
    const r = formRows[i];
    const langId = r[fLangIdx];
    const paramId = r[fParamIdx];
    const rawSeg = (r[fSegIdx] ?? '').trim();
    if (!langId || !rawSeg || langId === 'ZhongyuanYinyun') continue;
    const langInfo = langs.get(langId) ?? { zh: langId, group: '' };
    const ch = (params.get(paramId) || paramId).trim();
    const simpCh = toSimplified(ch, t2s);
    const displayCh = simpCh && simpCh !== ch ? `${ch}(${simpCh})` : ch;
    const ipa = convertCldfZihuiSegments(rawSeg, true);
    if (!ipa) continue;
    const key = `${langInfo.zh} · ${ch}`;
    if (seen.has(`${key}\t${ipa}`)) continue;
    seen.add(`${key}\t${ipa}`);
    outLines.push(`${key}\t${ipa}\t${langInfo.zh}（${langInfo.group}） · ${displayCh}`);
  }
  return outLines;
}

function buildLiu19Shard(langCsv, paramCsv, formsCsv) {
  const langs = new Map();
  const langRows = parseCsvRows(langCsv);
  const lHead = langRows[0];
  const lIdIdx = lHead.indexOf('ID');
  const lZhIdx = lHead.indexOf('ChineseName');
  const lGrpIdx = lHead.indexOf('DialectGroup');
  for (let i = 1; i < langRows.length; i++) {
    const r = langRows[i];
    langs.set(r[lIdIdx], { zh: r[lZhIdx] || r[lIdIdx], group: r[lGrpIdx] || '' });
  }
  const params = new Map();
  const paramRows = parseCsvRows(paramCsv);
  const pHead = paramRows[0];
  const pIdIdx = pHead.indexOf('ID');
  const pZhIdx = pHead.indexOf('Chinese_Gloss');
  const pNameIdx = pHead.indexOf('Name');
  for (let i = 1; i < paramRows.length; i++) {
    const r = paramRows[i];
    params.set(r[pIdIdx], (pZhIdx >= 0 ? r[pZhIdx] : '') || r[pNameIdx] || r[pIdIdx]);
  }
  const formRows = parseCsvRows(formsCsv);
  const fHead = formRows[0];
  const fLangIdx = fHead.indexOf('Language_ID');
  const fParamIdx = fHead.indexOf('Parameter_ID');
  const fSegIdx = fHead.indexOf('Segments');
  const fCharsIdx = fHead.indexOf('Chinese_Characters');
  const outLines = [];
  const seen = new Set();
  for (let i = 1; i < formRows.length; i++) {
    const r = formRows[i];
    const langId = r[fLangIdx];
    const paramId = r[fParamIdx];
    const rawSeg = (r[fSegIdx] ?? '').trim();
    const rawChars = fCharsIdx >= 0 ? (r[fCharsIdx] ?? '').replace(/[\s_]+/gu, '') : '';
    if (!langId || !rawSeg) continue;
    const langInfo = langs.get(langId) ?? { zh: langId, group: '' };
    const gloss = params.get(paramId) || paramId;
    const word = rawChars || gloss;
    const ipa = convertCldfZihuiSegments(rawSeg, false);
    if (!ipa) continue;
    const key = `${langInfo.zh} · ${word}`;
    if (seen.has(`${key}\t${ipa}`)) continue;
    seen.add(`${key}\t${ipa}`);
    outLines.push(`${key}\t${ipa}\t${langInfo.zh}（${langInfo.group}） · ${gloss}`);
  }
  return outLines;
}

// ============================================================================
// 7. WikiPron 10 Gap-Fill Dialects (`CUNY-CL/wikipron`, CC BY-SA 4.0)
// ============================================================================
function splitWikiPronToIpa(word, rawPhon) {
  // Collapse whitespace around superscript tone numerals & superscript minus first:
  // e.g. `ŋ a ² ¹ ³ ⁻ ⁵ ⁵ k ĩ ã ⁵ ² ⁻ ² ¹` -> `ŋa²¹³⁻⁵⁵ kĩã⁵²⁻²¹`
  const mergedTones = rawPhon
    .trim()
    .replace(/([⁰¹²³⁴⁵])\s+(?=[⁰¹²³⁴⁵⁻])/gu, '$1')
    .replace(/⁻\s+(?=[⁰¹²³⁴⁵])/gu, '⁻')
    .replace(/([⁰¹²³⁴⁵]+(?:⁻[⁰¹²³⁴⁵]+)?)\s*/gu, '$1 ');

  // Remove remaining intra-syllable spaces EXCEPT before syllable-boundary spaces inserted at tone endings
  // Wait: WikiPron places space between EVERY phone, so remove ALL spaces inside each tone-terminated chunk!
  const chunks = [];
  let cur = '';
  for (const part of mergedTones.trim().split(/([⁰¹²³⁴⁵]+(?:⁻[⁰¹²³⁴⁵]+)?)/gu)) {
    if (!part) continue;
    if (/^[⁰¹²³⁴⁵]+(?:⁻[⁰¹²³⁴⁵]+)?$/u.test(part)) {
      cur += part;
      chunks.push(cur.replace(/\s+/gu, ''));
      cur = '';
    } else {
      cur += part.replace(/\s+/gu, '');
    }
  }
  if (cur.trim()) {
    // Remaining toneless tail (rare neutral tone or corrupted syllable)
    chunks.push(cur.trim());
  }

  const hanCount = isPureHan(word) ? [...word].length : 0;
  if (hanCount > 1 && chunks.length !== hanCount) {
    // Reject misaligned multi-syllable WikiPron records instead of corrupting syllable counts
    return null;
  }
  if (chunks.length === 0) return null;

  const converted = chunks.map((chunk) => {
    let syl = chunk.replace(/([⁰¹²³⁴⁵]+)(?:⁻([⁰¹²³⁴⁵]+))?$/u, (_, cit, sandhi) => {
      const c = digitsToChao([...cit].map((x) => SUP_MAP[x] ?? '').join(''));
      if (!sandhi) return c;
      const s = digitsToChao([...sandhi].map((x) => SUP_MAP[x] ?? '').join(''));
      return `${c}(${s})`;
    });
    return cleanIpaString(syl);
  });
  return converted.join(' ');
}

function buildWikiPronShard(tsvText, t2s, defaultNote) {
  const entries = new Map();
  let totalRows = 0;
  let skippedMisaligned = 0;
  for (const rawLine of tsvText.split(/\r?\n/u)) {
    if (!rawLine) continue;
    const tab = rawLine.indexOf('\t');
    if (tab <= 0) continue;
    const word = rawLine.slice(0, tab).trim();
    const phon = rawLine.slice(tab + 1).trim();
    if (!word || !phon) continue;
    totalRows++;
    const ipa = splitWikiPronToIpa(word, phon);
    if (!ipa) {
      skippedMisaligned++;
      continue;
    }
    if (!entries.has(word)) entries.set(word, []);
    const arr = entries.get(word);
    if (!arr.includes(ipa)) arr.push(ipa);
  }
  const outLines = [];
  for (const [word, ipas] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    const note = simp && simp !== word ? `${defaultNote} · 简:${simp}` : defaultNote;
    outLines.push(`${word}\t${ipas.join('|')}\t${note}`);
  }
  for (const [word, ipas] of entries.entries()) {
    const simp = toSimplified(word, t2s);
    if (simp && !entries.has(simp)) {
      outLines.push(`${simp}\t${ipas.join('|')}\t繁:${word} · ${defaultNote}`);
    }
  }
  return { outLines, totalRows, skippedMisaligned };
}

// ============================================================================
// Main Orchestrator
// ============================================================================
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(LIC_DIR, { recursive: true });
  const { t2s, s2t } = loadOpenCcCharMaps();

  console.log('[1/11] Fetching upstream license texts...');
  const [cc0Text, syndictLicData, nanningMit, beidaLic, ningboLic, ciklinMit, wikipronApache, shupinGpl, zihuiLic, liuLic] = await Promise.all([
    fetchPinned('chhoetaigi', 'LICENSE').catch(() => ''),
    fetchPinned('hakka', 'LICENSE-DATA'),
    fetchPinned('nanning', 'LICENSE'),
    fetchPinned('beida', 'LICENSE'),
    fetchPinned('ningbo', 'LICENSE'),
    fetchPinned('ciklin', 'LICENSE'),
    fetchPinned('wikipron', 'LICENSE.txt'),
    fetchPinned('shupin', 'LICENSE.md'),
    fetchPinned('beidazihui', 'LICENSE'),
    fetchPinned('liusinitic', 'LICENSE'),
  ]);

  // Verify syndict/hakka README Zenodo DOI and WikiPron NOTICE absence
  const hakkaReadme = await fetchPinned('hakka', 'README.md');
  const zenodoMatch = /https:\/\/zenodo\.org\/records\/(\d+)/u.exec(hakkaReadme);
  const hakkaZenodo = zenodoMatch ? zenodoMatch[0] : 'https://zenodo.org/records/24754884';
  const wikipronNoticeCheck = await fetch(
    `https://raw.githubusercontent.com/${UPSTREAM.wikipron.repo}/${UPSTREAM.wikipron.commit}/NOTICE`,
  );
  if (wikipronNoticeCheck.ok) {
    throw new Error('Unexpected NOTICE file appeared in CUNY-CL/wikipron; update script to bundle it.');
  }

  // Write the 8 required license/attribution files under public/licenses/
  const ccBySaBody = syndictLicData.slice(syndictLicData.indexOf('Attribution-ShareAlike 4.0 International'));
  const cc0FallbackLegal = fs.existsSync(path.join(LIC_DIR, 'nk2028-cc0-1.0.txt'))
    ? '\n' + fs.readFileSync(path.join(LIC_DIR, 'nk2028-cc0-1.0.txt'), 'utf8')
    : '';
  const cc0Canonical = cc0Text && cc0Text.includes('Statement of Purpose')
    ? cc0Text
    : `CC0 1.0 Universal (Public Domain Dedication)\nSource: ChhoeTaigi_iTaigiHoataiTuichiautian.csv (iTaigi 華台對照典)\nUpstream: https://github.com/ChhoeTaigi/ChhoeTaigiDatabase/commit/${UPSTREAM.chhoetaigi.commit}\nFull Legal Code: https://creativecommons.org/publicdomain/zero/1.0/legalcode\n${cc0FallbackLegal}`;
  fs.writeFileSync(path.join(LIC_DIR, 'chhoetaigi-itaigi-cc0-1.0.txt'), cc0Canonical, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'cc-by-sa-4.0.txt'), ccBySaBody, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'nanning-dialect-manual-mit.txt'), nanningMit, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'beidasinitic-cc-by-4.0.txt'), beidaLic, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'ionkaon-dictionary-cc-by-4.0.txt'), ningboLic, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'ciklinbekin-mit.txt'), ciklinMit, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'wikipron-apache-2.0.txt'), wikipronApache, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'shupin-gpl-3.0.txt'), shupinGpl, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'beidazihui-cc-by-4.0.txt'), zihuiLic, 'utf8');
  fs.writeFileSync(path.join(LIC_DIR, 'liusinitic-cc-by-4.0.txt'), liuLic, 'utf8');

  const manifestShards = {};

  // 2. Taiwanese Hokkien (#7 CC0 & #1 CC BY-SA 4.0 kept as TWO separate shards on disk!)
  console.log('[2/8] Building Taiwanese Hokkien (#7 CC0 + #1 CC BY-SA 4.0)...');
  const itaigiCsv = await fetchPinned('chhoetaigi', 'ChhoeTaigiDatabase/ChhoeTaigi_iTaigiHoataiTuichiautian.csv');
  const taihoaCsv = await fetchPinned('chhoetaigi', 'ChhoeTaigiDatabase/ChhoeTaigi_TaihoaSoanntengTuichiautian.csv');
  const itaigiBuilt = buildChhoeTaigiShard(itaigiCsv, 'HoaBun', 'KipInput', 'HanLoTaibunKip', t2s);
  const taihoaBuilt = buildChhoeTaigiShard(taihoaCsv, 'HoaBun', 'KipInput', 'HanLoTaibunKip', t2s);
  manifestShards['nan-tw-itaigi.tsv.gz'] = {
    ...writeGzipShard('nan-tw-itaigi.tsv.gz', itaigiBuilt.outLines),
    dialectId: 'nan-tw',
    license: 'CC0-1.0',
    licenseFile: 'public/licenses/chhoetaigi-itaigi-cc0-1.0.txt',
    upstreamRepo: UPSTREAM.chhoetaigi.repo,
    commit: UPSTREAM.chhoetaigi.commit,
    sourceFiles: ['ChhoeTaigiDatabase/ChhoeTaigi_iTaigiHoataiTuichiautian.csv'],
    excludedFiles: ['TaijitToaSutian', 'MaryknollTaiengSutian', 'EmbreeTaiengSutian', 'KauiokpooTaigiSutian', 'KamJitian'],
    modifications: 'Filtered pure-Hanzi entries; converted KIP Tâi-lô to narrow IPA with right-dominant sandhi & -h glottal deletion; extracted single-char frequency table and OpenCC simplified aliases.',
  };
  manifestShards['nan-tw-taihoa.tsv.gz'] = {
    ...writeGzipShard('nan-tw-taihoa.tsv.gz', taihoaBuilt.outLines),
    dialectId: 'nan-tw',
    license: 'CC-BY-SA-4.0',
    licenseFile: 'public/licenses/cc-by-sa-4.0.txt',
    upstreamRepo: UPSTREAM.chhoetaigi.repo,
    commit: UPSTREAM.chhoetaigi.commit,
    sourceFiles: ['ChhoeTaigiDatabase/ChhoeTaigi_TaihoaSoanntengTuichiautian.csv'],
    excludedFiles: ['TaijitToaSutian', 'MaryknollTaiengSutian', 'EmbreeTaiengSutian', 'KauiokpooTaigiSutian', 'KamJitian'],
    modifications: 'Filtered pure-Hanzi entries; converted KIP Tâi-lô to narrow IPA with right-dominant sandhi & -h glottal deletion; extracted single-char table and OpenCC simplified aliases. Distributed as an independent GPLv3 §5 Mere Aggregation asset under CC BY-SA 4.0.',
  };
  console.log(`  nan-tw-itaigi: ${itaigiBuilt.outLines.length} rows | nan-tw-taihoa: ${taihoaBuilt.outLines.length} rows`);

  // 3. Meihui Hakka (raw data/ TSVs only, CC BY-SA 4.0)
  console.log('[3/8] Building Meihui Hakka (`syndict/hakka` raw data)...');
  const hakkaChars = await fetchPinned('hakka', 'data/meihui_char_table.tsv');
  const hakkaForms = await fetchPinned('hakka', 'data/meihui_forms.tsv');
  const hakkaBuilt = buildMeihuiHakkaShard(hakkaChars, hakkaForms, t2s);
  manifestShards['hak-mh.tsv.gz'] = {
    ...writeGzipShard('hak-mh.tsv.gz', hakkaBuilt.outLines),
    dialectId: 'hak-mh',
    license: 'CC-BY-SA-4.0',
    licenseFile: 'public/licenses/cc-by-sa-4.0.txt',
    upstreamRepo: UPSTREAM.hakka.repo,
    commit: UPSTREAM.hakka.commit,
    zenodo: hakkaZenodo,
    sourceFiles: ['data/meihui_char_table.tsv', 'data/meihui_forms.tsv'],
    excludedFiles: ['dist/*.dict.yaml (LGPL-3.0 mix)'],
    modifications: 'Converted General Hakka Pinyin to IPA (postalveolar t͡ʃ/t͡ʃʰ/ʃ, dual 6-tone char vs 8-tone-slot mapping), added OpenCC simplified lookup aliases. Distributed as an independent GPLv3 §5 Mere Aggregation asset under CC BY-SA 4.0.',
  };
  console.log(`  hak-mh: ${hakkaBuilt.outLines.length} rows (unmapped=${hakkaBuilt.stats.unmappedCount})`);

  // 4. Nanning Baakwaa & Nanning Tingzi Bingwaa (MIT)
  console.log('[4/8] Building Nanning Baakwaa & Pinghua (`leimaau/Nanning-Dialect-Manual`, MIT)...');
  const nnBaakwaa = await fetchPinned('nanning', '南寧白話單字讀音表(總表).tsv');
  const nnBingwaa = await fetchPinned('nanning', '南寧亭子平話單字讀音表(總表).tsv');
  const nnBaakwaaLines = buildNanningShard(nnBaakwaa, s2t);
  const nnBingwaaLines = buildNanningShard(nnBingwaa, s2t);
  manifestShards['yue-nn.tsv.gz'] = {
    ...writeGzipShard('yue-nn.tsv.gz', nnBaakwaaLines),
    dialectId: 'yue-nn',
    license: 'MIT',
    licenseFile: 'public/licenses/nanning-dialect-manual-mit.txt',
    upstreamRepo: UPSTREAM.nanning.repo,
    commit: UPSTREAM.nanning.commit,
    sourceFiles: ['南寧白話單字讀音表(總表).tsv'],
    excludedFiles: ['現代漢語詞彙表'],
    modifications: 'Stripped ∅ onset placeholder, mapped ASCII digits to Chao tone bars, normalized ̚ on unreleased oral stops and kept native ɬ, indexed Trad+Simp sorted by LEVEL.',
  };
  manifestShards['csp-nn.tsv.gz'] = {
    ...writeGzipShard('csp-nn.tsv.gz', nnBingwaaLines),
    dialectId: 'csp-nn',
    license: 'MIT',
    licenseFile: 'public/licenses/nanning-dialect-manual-mit.txt',
    upstreamRepo: UPSTREAM.nanning.repo,
    commit: UPSTREAM.nanning.commit,
    sourceFiles: ['南寧亭子平話單字讀音表(總表).tsv'],
    excludedFiles: ['現代漢語詞彙表'],
    modifications: 'Stripped ∅ onset placeholder, mapped ASCII digits to Chao tone bars, normalized ̚ on unreleased oral stops and kept native ɬ, indexed Trad+Simp sorted by LEVEL.',
  };
  console.log(`  yue-nn: ${nnBaakwaaLines.length} rows | csp-nn: ${nnBingwaaLines.length} rows`);

  // 5. Beida 18-Dialect CLDF (CC BY 4.0, catalogOnly)
  console.log('[5/8] Building Beida 18-Dialect CLDF (`lexibank/beidasinitic`, CC BY 4.0)...');
  const [bLang, bParam, bForms] = await Promise.all([
    fetchPinned('beida', 'cldf/languages.csv'),
    fetchPinned('beida', 'cldf/parameters.csv'),
    fetchPinned('beida', 'cldf/forms.csv'),
  ]);
  const beidaLines = buildBeida18Shard(bLang, bParam, bForms);
  manifestShards['beida-18.tsv.gz'] = {
    ...writeGzipShard('beida-18.tsv.gz', beidaLines),
    dialectId: 'beida-18',
    license: 'CC-BY-4.0',
    licenseFile: 'public/licenses/beidasinitic-cc-by-4.0.txt',
    upstreamRepo: UPSTREAM.beida.repo,
    commit: UPSTREAM.beida.commit,
    sourceFiles: ['cldf/languages.csv', 'cldf/parameters.csv', 'cldf/forms.csv'],
    modifications: 'Converted curated CLDF Segments (+ syllable boundaries) using explicit slash whitelist (preserving erhua vowels and Hefei/Yangzhou iĩ medial), merged bare-glide splits, added affricate tie-bars and -p/-t/-k unreleased marks, converted sandhi/citation tones to Chao citation(sandhi) while preserving neutral ⁰. Catalog-only comparative sandbox.',
  };
  console.log(`  beida-18: ${beidaLines.length} rows`);

  // 6. Ningbo Wu Single-Character (`ionkaon/dictionary/字表.tsv`, CC BY 4.0)
  console.log('[6/8] Building Ningbo Wu (`ionkaon/dictionary/字表.tsv`, CC BY 4.0)...');
  const ningboTsv = await fetchPinned('ningbo', '字表.tsv');
  const ningboLines = buildNingboShard(ningboTsv);
  manifestShards['wuu-nb.tsv.gz'] = {
    ...writeGzipShard('wuu-nb.tsv.gz', ningboLines),
    dialectId: 'wuu-nb',
    license: 'CC-BY-4.0',
    licenseFile: 'public/licenses/ionkaon-dictionary-cc-by-4.0.txt',
    upstreamRepo: UPSTREAM.ningbo.repo,
    commit: UPSTREAM.ningbo.commit,
    sourceFiles: ['字表.tsv'],
    excludedFiles: ['詞表.tsv', '出處/* columns & editorial notes stripped'],
    modifications: 'Applied clean-room Wugniu-to-IPA citation conversion on 字表.tsv only; stripped all source book citations/notes; normalized ŋ̍->ŋ̩ and bare ʔ.',
  };
  console.log(`  wuu-nb: ${ningboLines.length} rows`);

  // 7. 1929 Fuzhou (`only3km/ciklinbekin/DFDCharacters.txt`, MIT + 1929 PD)
  console.log('[7/8] Building 1929 Historical Fuzhou (`DFDCharacters.txt`, MIT + 1929 PD)...');
  const [dfdTxt, convertTsv] = await Promise.all([
    fetchPinned('ciklin', 'DFDCharacters.txt'),
    fetchPinned('ciklin', 'convert.tsv'),
  ]);
  if (!convertTsv.includes('春公') || convertTsv.includes('蔡士泮')) {
    throw new Error('Unexpected content in ciklinbekin/convert.tsv');
  }
  const fz1929Built = buildFuzhou1929Shard(dfdTxt, t2s);
  manifestShards['cdo-fz-1929.tsv.gz'] = {
    ...writeGzipShard('cdo-fz-1929.tsv.gz', fz1929Built.outLines),
    dialectId: 'cdo-fz-1929',
    license: 'MIT',
    licenseFile: 'public/licenses/ciklinbekin-mit.txt',
    upstreamRepo: UPSTREAM.ciklin.repo,
    commit: UPSTREAM.ciklin.commit,
    sourceFiles: ['DFDCharacters.txt', 'convert.tsv'],
    excludedFiles: ['CikLinBekIn.md'],
    modifications: 'Converted 1929 Foochow Dictionary character romanization to IPA with tight/loose vowel alternation and bare ʔ checked coda; added OpenCC simplified keys.',
  };
  console.log(`  cdo-fz-1929: ${fz1929Built.outLines.length} rows (unmapped=${fz1929Built.unmappedCount})`);

  // 8. WikiPron 10 Gap-Fill Dialects (CC BY-SA 4.0)
  console.log('[8/8] Building 10 WikiPron Gap-Fill Shards (`CC BY-SA 4.0`)...');
  const WIKIPRON_SPECS = [
    { id: 'wuu-sh', src: 'data/scrape/tsv/wuu_hani_shanghai_broad.tsv', note: '上海吴语 · Wiktionary 单字引用调（宽式浊音）' },
    { id: 'nan-tc', src: 'data/scrape/tsv/nan_hani_teochew_broad.tsv', note: '潮汕话 · Wiktionary' },
    { id: 'cdo-fz', src: 'data/scrape/tsv/cdo_hani_fuzhou_broad.tsv', note: '福州话 · Wiktionary' },
    { id: 'cpx-pt', src: 'data/scrape/tsv/cpx_hani_putian_broad.tsv', note: '莆仙话 · Wiktionary' },
    { id: 'hak-mx', src: 'data/scrape/tsv/hak_hani_meixian_broad.tsv', note: '梅县客家话 · Wiktionary' },
    { id: 'hsn-cs', src: 'data/scrape/tsv/hsn_hani_changsha_broad.tsv', note: '长沙湘语 · Wiktionary' },
    { id: 'cjy-ty', src: 'data/scrape/tsv/cjy_hani_taiyuan_broad.tsv', note: '太原晋语 · Wiktionary' },
    { id: 'mnp-jo', src: 'data/scrape/tsv/mnp_hani_jianou_broad.tsv', note: '建瓯闽北语 · Wiktionary' },
    { id: 'gan-nc', src: 'data/scrape/tsv/gan_hani_nanchang_broad.tsv', note: '南昌赣语 · Wiktionary' },
    { id: 'luh-lz', src: 'data/scrape/tsv/luh_hani_leizhou_broad.tsv', note: '雷州闽语 · Wiktionary' },
  ];
  for (const spec of WIKIPRON_SPECS) {
    const raw = await fetchPinned('wikipron', spec.src);
    const built = buildWikiPronShard(raw, t2s, spec.note);
    const dropRate = built.skippedMisaligned / Math.max(1, built.totalRows);
    console.log(`  ${spec.id}: ${built.outLines.length} rows (raw=${built.totalRows}, skipped=${built.skippedMisaligned}, ${(dropRate * 100).toFixed(1)}%)`);
    if (dropRate > 0.15) {
      throw new Error(`WikiPron alignment drop rate exceeded 15% for ${spec.id}: ${(dropRate * 100).toFixed(1)}%`);
    }
    const fname = `${spec.id}.tsv.gz`;
    manifestShards[fname] = {
      ...writeGzipShard(fname, built.outLines),
      dialectId: spec.id,
      license: 'CC-BY-SA-4.0',
      licenseFile: 'public/licenses/cc-by-sa-4.0.txt',
      upstreamRepo: UPSTREAM.wikipron.repo,
      commit: UPSTREAM.wikipron.commit,
      sourceFiles: [spec.src],
      modifications: 'Merged space-separated tone clusters, normalized z̩/ʐ̩->ɿ/ʅ and ŋ̍->ŋ̩, converted superscript ⁻ sandhi to Chao citation(sandhi) format, added OpenCC simplified lookup aliases. Distributed as an independent GPLv3 §5 Mere Aggregation asset under CC BY-SA 4.0.',
    };
  }

  // 9. Chengdu Shupin (`Papnas/shupin`, GPL-3.0)
  console.log('[9/11] Building Chengdu Sichuanese (`Papnas/shupin`, GPL-3.0)...');
  const shupinDict = await fetchPinned('shupin', 'shupin.dict.yaml');
  const shupinBuilt = buildChengduShupinShard(shupinDict, t2s);
  manifestShards['cmn-cd.tsv.gz'] = {
    ...writeGzipShard('cmn-cd.tsv.gz', shupinBuilt.outLines),
    dialectId: 'cmn-cd',
    license: 'GPL-3.0',
    licenseFile: 'public/licenses/shupin-gpl-3.0.txt',
    upstreamRepo: UPSTREAM.shupin.repo,
    commit: UPSTREAM.shupin.commit,
    sourceFiles: ['shupin.dict.yaml'],
    modifications: 'Converted Shupin dictionary following shupin_cendu.schema.yaml Chengdu algebra (入派阳平 5->2, 平翘合并 zh/ch/sh->z/c/s, hu->fu, r+i->ʐʅ, -e->ɛ, jqx+u5->io), restored primary-first weight ordering and simplified archaic collisions, converted Chengdu tones (55/21/53/213/33) to IPA, and added OpenCC simplified lookup keys.',
  };
  console.log(`  cmn-cd: ${shupinBuilt.outLines.length} rows (raw=${shupinBuilt.totalRows}, unmapped=${shupinBuilt.unmappedCount})`);

  // 10. Beida Hanyu Fangyin Zihui 18-Dialect CLDF (`lexibank/beidazihui`, CC BY 4.0, catalogOnly)
  console.log('[10/11] Building Beida Hanyu Fangyin Zihui CLDF (`lexibank/beidazihui`, CC BY 4.0)...');
  const [zhLang, zhParam, zhForms] = await Promise.all([
    fetchPinned('beidazihui', 'cldf/languages.csv'),
    fetchPinned('beidazihui', 'cldf/parameters.csv'),
    fetchPinned('beidazihui', 'cldf/forms.csv'),
  ]);
  const zihuiLines = buildBeidaZihuiShard(zhLang, zhParam, zhForms, t2s);
  manifestShards['beida-zihui.tsv.gz'] = {
    ...writeGzipShard('beida-zihui.tsv.gz', zihuiLines),
    dialectId: 'beida-zihui',
    license: 'CC-BY-4.0',
    licenseFile: 'public/licenses/beidazihui-cc-by-4.0.txt',
    upstreamRepo: UPSTREAM.beidazihui.repo,
    commit: UPSTREAM.beidazihui.commit,
    sourceFiles: ['cldf/languages.csv', 'cldf/parameters.csv', 'cldf/forms.csv'],
    modifications: 'Converted curated CLDF Segments (+ syllable boundaries) to normalized narrow IPA with Chao tone bars, excluded ZhongyuanYinyun historical rows. Catalog-only comparative sandbox.',
  };
  console.log(`  beida-zihui: ${zihuiLines.length} rows`);

  // 11. Liu et al. 19-Dialect Core Words CLDF (`lexibank/liusinitic`, CC BY 4.0, catalogOnly)
  console.log('[11/11] Building Liu et al. 19-Dialect Core Words CLDF (`lexibank/liusinitic`, CC BY 4.0)...');
  const [liuLang, liuParam, liuForms] = await Promise.all([
    fetchPinned('liusinitic', 'cldf/languages.csv'),
    fetchPinned('liusinitic', 'cldf/parameters.csv'),
    fetchPinned('liusinitic', 'cldf/forms.csv'),
  ]);
  const liuLines = buildLiu19Shard(liuLang, liuParam, liuForms);
  manifestShards['liu-19.tsv.gz'] = {
    ...writeGzipShard('liu-19.tsv.gz', liuLines),
    dialectId: 'liu-19',
    license: 'CC-BY-4.0',
    licenseFile: 'public/licenses/liusinitic-cc-by-4.0.txt',
    upstreamRepo: UPSTREAM.liusinitic.repo,
    commit: UPSTREAM.liusinitic.commit,
    sourceFiles: ['cldf/languages.csv', 'cldf/parameters.csv', 'cldf/forms.csv'],
    modifications: 'Converted curated CLDF Segments (+ syllable boundaries) to normalized narrow IPA with Chao tone bars, preserving citation/sandhi pairs. Catalog-only comparative sandbox.',
  };
  console.log(`  liu-19: ${liuLines.length} rows`);

  // Write comprehensive attribution file
  const attributionText = `VoxFigura Built-in Sinitic Dialect Dictionaries — Attribution & GPLv3 §5 Aggregation Notice
===============================================================================================

1. GPLv3 §5 Mere Aggregation Notice (CRITICAL LICENSE BOUNDARY):
   - VoxFigura application source code is licensed under GNU GPL-3.0-or-later.
   - All runtime dictionary shards inside \`public/vocal-tract/assets/sinitic-dialects-v1/\` marked
     \`CC-BY-SA-4.0\` (\`nan-tw-taihoa.tsv.gz\`, \`hak-mh.tsv.gz\`, and the 10 WikiPron Wiktionary shards)
     are distributed strictly as separate, independent aggregate data assets loaded dynamically at runtime.
   - These \`CC-BY-SA-4.0\` shards are NOT statically linked into program source code and are NOT
     relicensed under GPL-3.0-or-later; each shard remains governed by CC BY-SA 4.0 with no DRM or
     technological restrictions, and may be freely extracted and redistributed under CC BY-SA 4.0.
   - \`cmn-cd.tsv.gz\` (\`Papnas/shupin\`) is distributed as an independent data shard under \`GPL-3.0\`.
     In combination with VoxFigura source code (\`GPL-3.0-or-later\`), both are compatible under GPL v3;
     downstream redistributors wishing to redistribute the collection under a version strictly later than
     GPL-3.0 must remove or replace \`cmn-cd.tsv.gz\`.
   - All other shards use GPL-3.0-or-later-compatible permissive/attribution licenses (\`CC0-1.0\`, \`MIT\`, \`CC-BY-4.0\`).

2. Per-Source Attributions, Pinned Commits & Modifications:
   - ChhoeTaigi #7 (iTaigi 華台對照典): CC0-1.0 (\`nan-tw-itaigi.tsv.gz\`).
     Authors: g0v / iTaigi contributors via ChhoeTaigiDatabase (${UPSTREAM.chhoetaigi.repo} @ ${UPSTREAM.chhoetaigi.commit}).
   - ChhoeTaigi #1 (台華線頂對照典): CC BY-SA 4.0 (\`nan-tw-taihoa.tsv.gz\`).
     Authors: Prof. Cheng Liang-wei (鄭良偉), Prof. Iûⁿ Ún-giân (楊允言), & ChhoeTaigi volunteer editors (${UPSTREAM.chhoetaigi.repo} @ ${UPSTREAM.chhoetaigi.commit}).
     Hard-excluded from ChhoeTaigiDatabase: #2/#3/#4/#5/#6 (CC BY-NC-SA / CC BY-ND).
   - Syndict Meihui Hakka Wordlist (梅惠客家話詞表): CC BY-SA 4.0 (\`hak-mh.tsv.gz\`).
     Authors: Syndict Hakka Language Collective (薪典客家話小組, syndict.com) & contributors.
     Source: ${UPSTREAM.hakka.repo} @ ${UPSTREAM.hakka.commit} (${hakkaZenodo}), strictly raw \`data/meihui_*.tsv\` only (excluded \`dist/*.dict.yaml\`).
   - Nanning Dialect Manual (南寧話單字讀音表): MIT (\`yue-nn.tsv.gz\`, \`csp-nn.tsv.gz\`).
     Author: LeiMaau (${UPSTREAM.nanning.repo} @ ${UPSTREAM.nanning.commit}), strictly the two single-character tables.
   - Beida Sinitic Dialect Vocabularies CLDF (北大漢語方言詞彙): CC BY 4.0 (\`beida-18.tsv.gz\`).
     Derived from Peking University (1964) 《汉语方言词汇》; curated by Lexibank / Cross-Linguistic Data Formats (${UPSTREAM.beida.repo} @ ${UPSTREAM.beida.commit}).
   - Yongjiang / Ningbo Dialect Character Table (甬江話字詞表): CC BY 4.0 (\`wuu-nb.tsv.gz\`).
     Author: Shin Zoqchiuq (${UPSTREAM.ningbo.repo} @ ${UPSTREAM.ningbo.commit}), strictly \`字表.tsv\` only with book citations stripped (excluded \`詞表.tsv\`).
   - 1929 Dictionary of the Foochow Dialect (戚林八音 / 福州話字表): MIT + 1929 Public Domain (\`cdo-fz-1929.tsv.gz\`).
     Original 1929 3rd ed. by R. S. Maclay, C. C. Baldwin, & Samuel Howard Leger (d. 1960); digitized by Hector Sioh (${UPSTREAM.ciklin.repo} @ ${UPSTREAM.ciklin.commit}), strictly \`DFDCharacters.txt\` only (excluded 2001 \`CikLinBekIn.md\`).
   - English Wiktionary & WikiPron: CC BY-SA 4.0 (Wiktionary data) + Apache-2.0 (WikiPron scraper tools, ${UPSTREAM.wikipron.repo} @ ${UPSTREAM.wikipron.commit}).
     Authors: English Wiktionary contributors (https://en.wiktionary.org/, including community revisions derived from Module:zh/data/dial-pron) & Jackson L. Lee, Lucas F.E. Ashby, M. Elizabeth Garza, Yeonju Lee-Sikka, Sean Miller, Alan Wong, Arya D. McCarthy, & Kyle Gorman (LREC 2020, "Massively Multilingual Pronunciation Modeling with WikiPron").
   - Chengdu Shupin Dialect Lexicon (四川话通用拼音 · 成都词表): GPL-3.0 (\`cmn-cd.tsv.gz\`).
     Authors: Papnas, Ciphotis, & Shupin contributors (${UPSTREAM.shupin.repo} @ ${UPSTREAM.shupin.commit}).
   - Beida Hanyu Fangyin Zihui CLDF (北大《汉语方音字汇》18 点): CC BY 4.0 (\`beida-zihui.tsv.gz\`).
     Derived from Peking University (1962) 《汉语方音字汇》; curated by Lexibank / Cross-Linguistic Data Formats (${UPSTREAM.beidazihui.repo} @ ${UPSTREAM.beidazihui.commit}).
   - Liu et al. 19-Dialect Core Vocabulary CLDF (《现代汉语方言核心词·特征词集》19 点): CC BY 4.0 (\`liu-19.tsv.gz\`).
     Derived from Liu, Wang, & Bai (2007); curated by Lexibank / Cross-Linguistic Data Formats (${UPSTREAM.liusinitic.repo} @ ${UPSTREAM.liusinitic.commit}).
`;
  fs.writeFileSync(path.join(LIC_DIR, 'sinitic-dialects-attribution.txt'), attributionText, 'utf8');

  const manifest = {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    aggregationNotice:
      'VoxFigura source code is licensed under GPL-3.0-or-later. Runtime dictionary shards in this directory labeled CC-BY-SA-4.0 are independent GPLv3 Section 5 aggregate data assets governed solely by CC BY-SA 4.0 (not relicensed to GPL-3.0-or-later), shipped without DRM and freely extractable under CC BY-SA 4.0.',
    totalBytes: Object.values(manifestShards).reduce((acc, s) => acc + s.bytes, 0),
    totalShards: Object.keys(manifestShards).length,
    files: manifestShards,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\nDONE: ${manifest.totalShards} shards written (${(manifest.totalBytes / 1024 / 1024).toFixed(2)} MiB total).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

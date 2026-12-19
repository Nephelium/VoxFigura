#!/usr/bin/env node
/**
 * Build script for VoxFigura built-in Middle Chinese (Qieyun / Guangyun) 7-scheme dictionaries:
 *   public/vocal-tract/assets/mc-qieyun-v1/
 *
 * Build-time tooling (`tshet-uinh`, `tshet-uinh-deriver-tools`) and downloaded upstream files live
 * strictly inside `.cache/mc-qieyun-build/` (gitignored) and are never added to `package.json`.
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const REPO_ROOT = process.cwd();
const CACHE_ROOT = path.join(REPO_ROOT, '.cache', 'mc-qieyun-build');
const UPSTREAM_DIR = path.join(CACHE_ROOT, 'upstream');
const VERIFY_DIR = path.join(CACHE_ROOT, 'verify');
const OUT_DIR = path.join(REPO_ROOT, 'public', 'vocal-tract', 'assets', 'mc-qieyun-v1');
const SCHEMES_DIR = path.join(OUT_DIR, 'schemes');

const TshetUinh = require(path.join(CACHE_ROOT, 'node_modules', 'tshet-uinh'));
const Tools = require(path.join(CACHE_ROOT, 'node_modules', 'tshet-uinh-deriver-tools'));
globalThis.TshetUinh = TshetUinh;

// ---------------------------------------------------------------------------
// 1. Deterministic Zhengzhang Shangfang 38 x 160 system (Upper & Middle Chinese)
// ---------------------------------------------------------------------------
const ZZ_INIT_INDEX = {
  幫: 1, 滂: 2, 並: 3, 明: 4,
  端: 5, 透: 6, 定: 7, 泥: 8,
  知: 9, 徹: 10, 澄: 11, 孃: 12,
  精: 13, 清: 14, 從: 15, 心: 16, 邪: 17,
  莊: 18, 初: 19, 崇: 20, 生: 21, 俟: 22,
  章: 23, 昌: 24, 常: 25, 書: 26, 船: 27,
  見: 28, 溪: 29, 羣: 30, 疑: 31, 曉: 32, 匣: 33, 影: 34, 云: 35, 以: 36,
  來: 37, 日: 38,
};

const ZZ_INITIALS = {
  1: 'p', 2: 'pʰ', 3: 'b', 4: 'm',
  5: 't', 6: 'tʰ', 7: 'd', 8: 'n',
  9: 'ʈ', 10: 'ʈʰ', 11: 'ɖ', 12: 'ɳ',
  13: 'ts', 14: 'tsʰ', 15: 'dz', 16: 's', 17: 'z',
  18: 'tʃ', 19: 'tʃʰ', 20: 'dʒ', 21: 'ʃ', 22: 'ʒ',
  23: 'tɕ', 24: 'tɕʰ', 25: 'dʑ', 26: 'ɕ', 27: 'ʑ',
  28: 'k', 29: 'kʰ', 30: 'ɡ', 31: 'ŋ',
  32: 'h', 33: 'ɦ', 34: 'ʔ', 35: 'ɦ', 36: 'j',
  37: 'l', 38: 'ȵ',
};

const ZZ_FIN_CONV = {
  冬: '沃', 東: '屋', 江: '覺', 鍾: '燭', 真: '質', 眞: '質',
  臻: '櫛', 諄: '術', 痕: '麧', 魂: '沒', 欣: '迄', 殷: '迄', 文: '物',
  寒: '曷', 桓: '末', 元: '月', 刪: '黠', 山: '鎋', 仙: '薛', 先: '屑',
  唐: '鐸', 陽: '藥', 庚: '陌', 耕: '麥', 清: '昔', 青: '錫', 登: '德',
  蒸: '職', 侵: '緝', 談: '盍', 嚴: '業', 凡: '乏', 銜: '狎', 咸: '洽',
  鹽: '葉', 添: '怗', 覃: '合',
};

const ZZ_FIN_SIMPLE = {
  冬: 5, 沃: 6, 鍾: 7, 燭: 8, 江: 9, 覺: 10, 之: 19, 魚: 22, 模: 23, 虞: 24,
  咍: 41, 灰: 42, 臻: 46, 諄: 47, 櫛: 51, 術: 52, 痕: 53, 麧: 54, 魂: 55, 沒: 56,
  欣: 57, 迄: 58, 文: 59, 物: 60, 寒: 61, 桓: 62, 曷: 63, 末: 64, 豪: 89, 肴: 90,
  蕭: 93, 歌: 94, 蒸: 133, 尤: 136, 侯: 137, 幽: 138, 談: 143, 盍: 144, 嚴: 145, 凡: 146,
  業: 147, 乏: 148, 銜: 149, 狎: 150, 咸: 151, 洽: 152, 添: 157, 怗: 158, 覃: 159, 合: 160,
};

const ZZ_FIN_OPEN = {
  微開: 20, 微合: 21, 泰開: 25, 泰合: 26, 廢開: 27, 廢合: 28,
  夬開: 29, 夬合: 30, 佳開: 31, 佳合: 32, 皆開: 33, 皆合: 34,
  齊開: 39, 齊合: 40, 元開: 65, 元合: 66, 月開: 67, 月合: 68,
  刪開: 69, 刪合: 70, 黠開: 71, 黠合: 72, 山開: 73, 山合: 74,
  鎋開: 75, 鎋合: 76, 先開: 85, 先合: 86, 屑開: 87, 屑合: 88,
  唐開: 101, 唐合: 102, 鐸開: 103, 鐸合: 104, 陽開: 105, 陽合: 106,
  藥開: 107, 藥合: 108, 耕開: 117, 耕合: 118, 麥開: 119, 麥合: 120,
  清開: 121, 清合: 122, 昔開: 123, 昔合: 124, 青開: 125, 青合: 126,
  錫開: 127, 錫合: 128, 登開: 129, 登合: 130, 德開: 131, 德合: 132,
  職開: 134, 職合: 135,
};

const ZZ_FIN_DENG_OPEN = {
  支三開: 11, 支三合: 12, 支重鈕三開: 13, 支重鈕三合: 14,
  脂三開: 15, 脂三合: 16, 脂重鈕四開: 15, 脂重鈕四合: 16, 脂重鈕三開: 17, 脂重鈕三合: 18,
  祭三開: 35, 祭三合: 36, 祭重鈕四開: 35, 祭重鈕四合: 36, 祭重鈕三開: 37, 祭重鈕三合: 38,
  戈一合: 95, 戈三開: 96, 戈三合: 97,
  仙三開: 77, 仙三合: 78, 仙重鈕三開: 79, 仙重鈕三合: 80,
  薛三開: 81, 薛三合: 82, 薛重鈕三開: 83, 薛重鈕三合: 84,
  麻二開: 98, 麻二合: 99, 麻三開: 100,
  陌二開: 113, 陌二合: 114, 陌三開: 115, 陌三合: 116,
  庚二開: 109, 庚二合: 110, 庚三開: 111, 庚三合: 112, 庚重鈕三開: 111, 庚重鈕三合: 112,
};

const ZZ_FIN_DENG = {
  東一: 1, 東三: 2, 屋一: 3, 屋三: 4,
  宵三: 91, 宵重鈕四: 91, 宵重鈕三: 92,
  侵三: 139, 侵重鈕三: 140, 緝三: 141, 緝重鈕三: 142,
  葉三: 155, 葉重鈕三: 156, 鹽三: 153, 鹽重鈕三: 154,
  真三: 43, 真重鈕四: 43, 質三: 48, 質重鈕四: 48,
};

const ZZ_FIN_OPENNESS = {
  真開: 44, 真合: 45, 質開: 49, 質合: 50,
};

const ZZ_FINALS = {
  1: 'uŋ', 2: 'ɨuŋ', 3: 'uk̚', 4: 'ɨuk̚', 5: 'uoŋ',
  6: 'uok̚', 7: 'ɨoŋ', 8: 'ɨok̚', 9: 'ˠʌŋ', 10: 'ˠʌk̚',
  11: 'iᴇ', 12: 'iuᴇ', 13: 'ˠiᴇ', 14: 'ˠiuᴇ', 15: 'iɪ',
  16: 'iuɪ', 17: 'ˠiɪ', 18: 'ˠiuɪ', 19: 'ɨ', 20: 'ɨi',
  21: 'ʉi', 22: 'ɨʌ', 23: 'uo', 24: 'ɨo', 25: 'ɑi',
  26: 'uɑi', 27: 'ɨɐi', 28: 'ʉɐi', 29: 'ˠai', 30: 'ˠuai',
  31: 'ˠɛ', 32: 'ˠuɛ', 33: 'ˠɛi', 34: 'ˠuɛi', 35: 'iᴇi',
  36: 'iuᴇi', 37: 'ˠiᴇi', 38: 'ˠiuᴇi', 39: 'ei', 40: 'wei',
  41: 'ʌi', 42: 'uʌi', 43: 'iɪn', 44: 'ˠiɪn', 45: 'ˠiuɪn',
  46: 'ɪn', 47: 'iuɪn', 48: 'iɪt̚', 49: 'ˠiɪt̚', 50: 'ˠiuɪt̚',
  51: 'ɪt̚', 52: 'iuɪt̚', 53: 'ən', 54: 'ət̚', 55: 'uən',
  56: 'uət̚', 57: 'ɨn', 58: 'ɨt̚', 59: 'ɨun', 60: 'ɨut̚',
  61: 'ɑn', 62: 'uɑn', 63: 'ɑt̚', 64: 'uɑt̚', 65: 'ɨɐn',
  66: 'ʉɐn', 67: 'ɨɐt̚', 68: 'ʉɐt̚', 69: 'ˠan', 70: 'ˠuan',
  71: 'ˠat̚', 72: 'ˠuat̚', 73: 'ˠɛn', 74: 'ˠuɛn', 75: 'ˠɛt̚',
  76: 'ˠuɛt̚', 77: 'iᴇn', 78: 'iuᴇn', 79: 'ˠiᴇn', 80: 'ˠiuᴇn',
  81: 'iᴇt̚', 82: 'iuᴇt̚', 83: 'ˠiᴇt̚', 84: 'ˠiuᴇt̚', 85: 'en',
  86: 'wen', 87: 'et̚', 88: 'wet̚', 89: 'ɑu', 90: 'ˠau',
  91: 'iᴇu', 92: 'ˠiᴇu', 93: 'eu', 94: 'ɑ', 95: 'uɑ',
  96: 'ɨɑ', 97: 'ɨuɑ', 98: 'ˠa', 99: 'ˠua', 100: 'ia',
  101: 'ɑŋ', 102: 'wɑŋ', 103: 'ɑk̚', 104: 'wɑk̚', 105: 'ɨɐŋ',
  106: 'ʉɐŋ', 107: 'ɨɐk̚', 108: 'ʉɐk̚', 109: 'ˠæŋ', 110: 'ˠwæŋ',
  111: 'ˠiæŋ', 112: 'ˠwiæŋ', 113: 'ˠæk̚', 114: 'ˠwæk̚', 115: 'ˠiæk̚',
  116: 'ˠwiæk̚', 117: 'ˠɛŋ', 118: 'ˠwɛŋ', 119: 'ˠɛk̚', 120: 'ˠwɛk̚',
  121: 'iᴇŋ', 122: 'wiᴇŋ', 123: 'iᴇk̚', 124: 'wiᴇk̚', 125: 'eŋ',
  126: 'weŋ', 127: 'ek̚', 128: 'wek̚', 129: 'əŋ', 130: 'wəŋ',
  131: 'ək̚', 132: 'wək̚', 133: 'ɨŋ', 134: 'ɨk̚', 135: 'wɨk̚',
  136: 'ɨu', 137: 'əu', 138: 'iɪu', 139: 'iɪm', 140: 'ˠiɪm',
  141: 'iɪp̚', 142: 'ˠiɪp̚', 143: 'ɑm', 144: 'ɑp̚', 145: 'ɨɐm',
  146: 'ɨɐm', 147: 'ɨɐp̚', 148: 'ɨɐp̚', 149: 'ˠam', 150: 'ˠap̚',
  151: 'ˠɛm', 152: 'ˠɛp̚', 153: 'iᴇm', 154: 'ˠiᴇm', 155: 'iᴇp̚',
  156: 'ˠiᴇp̚', 157: 'em', 158: 'ep̚', 159: 'ʌm', 160: 'ʌp̚',
};

function mapPosToZhengzhangIndices(pos) {
  let rime = pos.韻;
  if (pos.聲 === '入') rime = ZZ_FIN_CONV[rime] || rime;
  const initIdx = ZZ_INIT_INDEX[pos.母];
  const openness = pos.呼 ?? '';
  let deng = pos.等;
  if (pos.類 === 'A') {
    deng = (rime === '脂' || rime === '祭' || rime === '宵' || rime === '真' || rime === '質') ? '重鈕四' : '三';
  } else if (pos.類 === 'B') {
    deng = (rime === '庚' || rime === '陌') ? '三' : '重鈕三';
  } else if (pos.類 === 'C') {
    deng = '三';
  }
  if (rime === '麻' && deng === '四') deng = '三';
  if (rime === '脂' && deng === '四') deng = '重鈕四';

  let finIdx = null;
  if (rime === '真' || rime === '質') {
    const zhuang = ['莊', '初', '崇', '生', '俟'].includes(pos.母);
    const grave = ['幫', '滂', '並', '明', '見', '溪', '羣', '疑', '影', '曉'].includes(pos.母);
    if (!zhuang && openness === '合' && (pos.類 === 'A' || !grave)) {
      finIdx = rime === '真' ? 47 : 52; // 諄 / 術
    } else if (pos.類 === 'B') {
      finIdx = ZZ_FIN_OPENNESS[rime + (openness || '開')];
    } else {
      finIdx = ZZ_FIN_DENG[rime + '三'];
    }
  } else if (rime === '歌') {
    if (deng === '一' && openness === '合') finIdx = ZZ_FIN_DENG_OPEN['戈一合'];
    else if (deng === '三') finIdx = ZZ_FIN_DENG_OPEN['戈三' + (openness || '開')];
    else finIdx = ZZ_FIN_SIMPLE['歌'];
  } else if (rime === '寒' || rime === '曷') {
    finIdx = openness === '合' ? ZZ_FIN_SIMPLE[rime === '寒' ? '桓' : '末'] : ZZ_FIN_SIMPLE[rime];
  } else if (rime === '殷' || rime === '迄') {
    finIdx = ZZ_FIN_SIMPLE[rime === '殷' ? '欣' : '迄'];
  } else if (ZZ_FIN_SIMPLE[rime]) {
    finIdx = ZZ_FIN_SIMPLE[rime];
  } else if (ZZ_FIN_OPEN[rime + (openness || '開')]) {
    finIdx = ZZ_FIN_OPEN[rime + (openness || '開')];
  } else if (ZZ_FIN_DENG[rime + deng]) {
    finIdx = ZZ_FIN_DENG[rime + deng];
  } else if (ZZ_FIN_DENG_OPEN[rime + deng + (openness || '開')]) {
    finIdx = ZZ_FIN_DENG_OPEN[rime + deng + (openness || '開')];
  }
  if (!initIdx || !finIdx) {
    throw new Error(`Unmapped Zhengzhang position: ${pos.描述} (rime=${rime}, deng=${deng}, open=${openness})`);
  }
  return { initIdx, finIdx };
}

function deriveZhengzhangBare(pos) {
  const { initIdx, finIdx } = mapPosToZhengzhangIndices(pos);
  return ZZ_INITIALS[initIdx] + ZZ_FINALS[finIdx];
}

// ---------------------------------------------------------------------------
// 2. Polyhedron Middle Chinese IPA (2014 Col G & 2022 Col H + L19–22 videos)
//    Primary sources:
//    - Official Google Sheet《切韻拼音彙集》(Columns G 2014 & H 2022, 聲母/韻母/聲調/例字)
//    - Bilibili《中古漢語語音敎程》(polyhedron古韻, L01–L18 early & L19–L22 2023–2026 updates)
//    - Blog《論中古漢語見組一、二、四等字聲母爲小舌音》(2016)
//    Notes:
//    - Spoken 梗攝 codas use `-ŋ / -k̚` per L10/L11/L19/L22 live readings & Sheet 例字 tab.
//    - Sinological `ȵ / ᴀ / ᴇ / g` normalized to standard IPA `ɲ / ɑ / e·ɛ / ɡ` for M33 parity.
// ---------------------------------------------------------------------------
const POLY_ACUTE_A_INITIALS = new Set(['精', '清', '從', '心', '邪', '章', '昌', '常', '書', '船', '日', '以']);
const POLY_SHANG_ZHUANG = new Set(['莊', '初', '崇', '生', '俟']);
const POLY_SHANG_ZHI = new Set(['知', '徹', '澄', '孃']);

function isPolyHekou(pos, head) {
  const is = (...x) => pos.屬於(...x);
  if (is`幫組 灰韻` && [...'𤗏啡䆀俖倍'].includes(head)) return false;
  if (is`並母 歌韻` && head === '爸') return false;
  return (
    is`合口` ||
    is`文韻` ||
    is`虞韻` ||
    is`鍾韻` ||
    is`魂韻` ||
    is`凡韻` ||
    (is`幫組 C類` && is`微廢元歌陽韻`) ||
    is`幫組 灰魂寒歌凡韻` ||
    (is`嚴韻` && [...'凵𠑆猲䎎𦑣'].includes(head))
  );
}

function resolvePolyInitial(pos, head, version) {
  const is = (...x) => pos.屬於(...x);
  if (head === '疓' && is`泥母`) return 'ɲ';
  if (head === '䔾' && is`匣母`) return 'j';
  if (head === '𩭿' && is`孃母`) return 'ɲ';
  if (head === '爹' && is`端母 麻韻 四等`) return 't';

  if (version === '2022') {
    if (pos.母 === '見') return pos.等 === '三' ? 'k' : 'q';
    if (pos.母 === '溪') return pos.等 === '三' ? 'kʰ' : 'qʰ';
    if (pos.母 === '疑') return pos.等 === '三' ? 'ŋ' : 'ɴ';
    if (pos.母 === '匣') return 'ʁ';
    if (pos.母 === '云') return 'ɰ';
  }
  return {
    幫: 'p', 滂: 'pʰ', 並: 'b', 明: 'm',
    端: 't', 透: 'tʰ', 定: 'd', 泥: 'n', 來: 'l',
    知: 'ʈ', 徹: 'ʈʰ', 澄: 'ɖ', 孃: 'ɳ',
    見: 'k', 溪: 'kʰ', 羣: 'ɡ', 疑: 'ŋ',
    影: 'ʔ', 曉: 'h', 匣: 'ɦ', 云: '',
    精: 'ts', 清: 'tsʰ', 從: 'dz', 心: 's', 邪: 'z',
    莊: 'tʂ', 初: 'tʂʰ', 崇: 'dʐ', 生: 'ʂ', 俟: 'ʐ',
    章: 'tɕ', 昌: 'tɕʰ', 常: 'dʑ', 書: 'ɕ', 船: 'ʑ', 日: 'ɲ', 以: 'j',
  }[pos.母];
}

function coalescePolyInitialFinal(init, fin, pos, version) {
  let outInit = init;
  let outFin = fin;

  // Entering tone stop codas
  if (pos.聲 === '入') {
    outFin = outFin.replace(/ŋ$/u, 'k').replace(/n$/u, 't').replace(/m$/u, 'p');
  }

  // 以母 (j) absorbs palatal/central glides; coalesces rounded medials to ɥ
  if (outInit === 'j') {
    if (outFin.startsWith('j')) {
      outFin = outFin.slice(1);
    } else if (outFin.startsWith('ɨ̯') || outFin.startsWith('ɪ̯')) {
      outFin = outFin.slice(2);
    } else if (outFin.startsWith('ɥ')) {
      outInit = 'ɥ';
      outFin = outFin.slice(1);
    } else if (outFin.startsWith('ʉ̯') || outFin.startsWith('ʏ̯')) {
      outInit = 'ɥ';
      outFin = outFin.slice(2);
    } else if (outFin.startsWith('ɪɨ')) {
      outFin = outFin.slice(1);
    }
  }

  // Edge case: 2014 zero-initial 云母 + 廢非去 (1444 倄, polyhedron.js `i'uaix`) keeps palatal onset
  if (version === '2014' && outInit === '' && pos.母 === '云' && pos.韻 === '廢' && pos.聲 !== '去') {
    outInit = 'j';
  }

  return (outInit + outFin).replaceAll('g', 'ɡ');
}

function derivePolyhedron2014Bare(pos, head) {
  const init = resolvePolyInitial(pos, head, '2014');
  const hekou = isPolyHekou(pos, head);
  const rime = pos.韻;
  const deng = pos.等;
  const lei = pos.類;
  const isZhuang = POLY_SHANG_ZHUANG.has(pos.母);
  const isZhi = POLY_SHANG_ZHI.has(pos.母);
  const isLabial = pos.屬於('幫組');
  const isAcuteA = POLY_ACUTE_A_INITIALS.has(pos.母);
  const isA = lei === 'A' || (lei === null && isAcuteA);

  let fin = '';
  switch (rime) {
    // 果攝
    case '歌':
      if (deng === '一') fin = hekou ? 'wɑ' : 'ɑ';
      else fin = hekou ? 'ɥɑ' : 'jɑ';
      break;
    // 假攝
    case '麻':
      if (deng === '二') fin = hekou ? 'ua' : 'ɯa';
      else fin = 'ja'; // 三A & 麻四 (爹)
      break;
    // 遇攝
    case '模': fin = 'o'; break;
    case '魚': fin = 'jɤ'; break;
    case '虞': fin = 'ɥo'; break;
    // 蟹攝
    case '咍': fin = 'ʌɪ'; break;
    case '灰': fin = hekou ? 'wɔɪ' : 'ʌɪ'; break;
    case '皆': fin = hekou ? 'uɐɪ' : 'ɯɐɪ'; break;
    case '佳': fin = hekou ? 'uæ' : 'ɯæ'; break;
    case '齊': fin = hekou ? 'we' : 'e'; break;
    case '泰': fin = hekou ? 'wɑj' : 'ɑj'; break;
    case '夬': fin = hekou ? 'uaj' : 'ɯaj'; break;
    case '祭':
      if (pos.聲 !== '去') fin = hekou ? 'we' : 'e'; // 319 臡 / 320 栘 (polyhedron.js 祭非去 -> 齊)
      else if (isA) fin = hekou ? 'ɥɛj' : 'jɛj';
      else fin = hekou ? 'ʏɛj' : 'ɪɛj';
      break;
    case '廢':
      if (pos.聲 !== '去') fin = hekou ? 'wɔɪ' : 'ʌɪ'; // 1444 倄 / 1454 茝 / 1460 佁 / 1464 䑂 (polyhedron.js 廢非去 -> 灰/咍)
      else fin = hekou ? 'ɥɐj' : 'jɐj';
      break;
    // 止攝
    case '支':
      if (isA) fin = hekou ? 'ɥe' : 'je';
      else fin = hekou ? 'ʏe' : 'ɪe';
      break;
    case '脂':
      if (deng === '四') {
        fin = 'i'; // 定開四脂去 地
      } else if (hekou) {
        fin = isA ? 'ɥi' : 'ʏɪ';
      } else if (lei === 'A') {
        fin = 'ji';
      } else if (lei === null && isAcuteA) {
        fin = 'i';
      } else {
        fin = 'ɪ';
      }
      break;
    case '之': fin = (isZhuang || isZhi) ? 'ɨ' : 'ɪɨ'; break;
    case '微': fin = hekou ? 'ɥɯɪ' : 'jɯɪ'; break;
    // 效攝
    case '豪': fin = 'ɑʊ'; break;
    case '肴': fin = 'ɯaʊ'; break;
    case '宵': fin = isA ? 'jɛʊ' : 'ɪɛʊ'; break;
    case '蕭': fin = 'eʊ'; break;
    // 流攝
    case '侯': fin = isLabial ? 'u' : 'ɯu'; break;
    case '尤': fin = 'jɯu'; break;
    case '幽': fin = 'ʏʉ'; break;
    // 咸攝
    case '談': fin = 'ɑm'; break;
    case '覃': fin = 'ʌm'; break;
    case '銜': fin = 'ɯam'; break;
    case '咸': fin = 'ɯɛm'; break;
    case '嚴': fin = hekou ? 'ɥɐm' : 'jɐm'; break;
    case '凡': fin = 'ɥɐm'; break;
    case '鹽': fin = isA ? 'jɛm' : 'ɪɛm'; break;
    case '添': fin = 'em'; break;
    // 深攝
    case '侵': fin = lei === 'A' ? 'jɪm' : 'ɪm'; break;
    // 山攝
    case '寒': fin = hekou ? 'wɑn' : 'ɑn'; break;
    case '刪': fin = hekou ? 'uan' : 'ɯan'; break;
    case '山': fin = hekou ? 'uɛn' : 'ɯɛn'; break;
    case '元': fin = hekou ? 'ɥɐn' : 'jɐn'; break;
    case '仙':
      if (isA) fin = hekou ? 'ɥɛn' : 'jɛn';
      else fin = hekou ? 'ʏɛn' : 'ɪɛn';
      break;
    case '先': fin = hekou ? 'wen' : 'en'; break;
    // 臻攝
    case '痕': fin = 'ən'; break;
    case '魂': fin = 'wən'; break;
    case '臻': fin = 'ɨn'; break;
    case '真':
      if (hekou) {
        const isZhun = lei === 'A' || (lei === null && !isZhuang);
        fin = isZhun ? 'yn' : 'ʏn';
      } else if (lei === 'A') {
        fin = 'jin';
      } else if (lei === null && isAcuteA) {
        fin = 'in';
      } else {
        fin = 'ɪn';
      }
      break;
    case '殷': fin = 'jɨn'; break;
    case '文': fin = 'ɥʉn'; break;
    // 宕攝
    case '唐': fin = hekou ? 'wɑŋ' : 'ɑŋ'; break;
    case '陽': fin = hekou ? 'ɥɑŋ' : (isZhuang ? 'ɪɑŋ' : 'jɑŋ'); break;
    // 梗攝 (spoken -ŋ/-k̚ per tutorial & Sheet 例字)
    case '耕': fin = hekou ? 'uɛŋ' : 'ɯɛŋ'; break;
    case '庚':
      if (deng === '二') fin = hekou ? 'uɐŋ' : 'ɯɐŋ';
      else fin = hekou ? 'ʏɐŋ' : 'ɪɐŋ';
      break;
    case '清': fin = hekou ? 'ɥɛŋ' : 'jɛŋ'; break;
    case '青': fin = hekou ? 'weŋ' : 'eŋ'; break;
    // 曾攝
    case '登': fin = hekou ? 'wɯŋ' : 'ɯŋ'; break;
    case '蒸': fin = hekou ? 'ʏʉŋ' : 'ɪɨŋ'; break;
    // 通攝
    case '冬': fin = 'uŋ'; break;
    case '東': fin = deng === '一' ? 'ʊŋ' : ((isZhi || isZhuang) ? 'ɪʊŋ' : 'jʊŋ'); break;
    case '鍾': fin = 'ɥoŋ'; break;
    // 江攝
    case '江': fin = 'ɯɔŋ'; break;
    default:
      throw new Error(`Unmapped Polyhedron 2014 rime: ${pos.描述}`);
  }
  return coalescePolyInitialFinal(init, fin, pos, '2014');
}

function derivePolyhedron2022Bare(pos, head) {
  const init = resolvePolyInitial(pos, head, '2022');
  const hekou = isPolyHekou(pos, head);
  const rime = pos.韻;
  const deng = pos.等;
  const lei = pos.類;
  const isZhuang = POLY_SHANG_ZHUANG.has(pos.母);
  const isAcuteA = POLY_ACUTE_A_INITIALS.has(pos.母);
  const isA = lei === 'A' || (lei === null && isAcuteA);

  let fin = '';
  switch (rime) {
    // 果攝
    case '歌':
      if (deng === '一') fin = hekou ? 'wɑ' : 'ɑ';
      else fin = hekou ? 'ʉ̯ɑ' : 'ɨ̯ɑ';
      break;
    // 假攝
    case '麻':
      if (deng === '二') fin = hekou ? 'u̯a' : 'ɯ̯a';
      else fin = 'ja'; // 三A & 麻四 (爹)
      break;
    // 遇攝
    case '模': fin = 'o'; break;
    case '魚': fin = 'ɨ̯ɤ'; break;
    case '虞': fin = 'ʉ̯o'; break;
    // 蟹攝 (incorporating L19 & 2026 L22 video updates: 皆 ɯ̯ɛɪ̯/u̯ɛɪ̯, 廢 ɨ̯ɜj/ʉ̯ɜj, 齊 e/we)
    case '咍': fin = 'ʌɪ̯'; break;
    case '灰': fin = hekou ? 'wɔɪ̯' : 'ʌɪ̯'; break;
    case '皆': fin = hekou ? 'u̯ɛɪ̯' : 'ɯ̯ɛɪ̯'; break;
    case '佳': fin = hekou ? 'u̯ɛ' : 'ɯ̯ɛ'; break;
    case '齊': fin = hekou ? 'we' : 'e'; break;
    case '泰': fin = hekou ? 'wɑj' : 'ɑj'; break;
    case '夬': fin = hekou ? 'u̯aj' : 'ɯ̯aj'; break;
    case '祭':
      if (pos.聲 !== '去') fin = hekou ? 'we' : 'e'; // 319 臡 / 320 栘 (polyhedron.js 祭非去 -> 齊)
      else if (isA) fin = hekou ? 'ɥɛj' : 'jɛj';
      else fin = hekou ? 'ʏ̯ɛj' : 'ɪ̯ɛj';
      break;
    case '廢':
      if (pos.聲 !== '去') fin = hekou ? 'wɔɪ̯' : 'ʌɪ̯'; // 1444 倄 / 1454 茝 / 1460 佁 / 1464 䑂 (polyhedron.js 廢非去 -> 灰/咍)
      else fin = hekou ? 'ʉ̯ɜj' : 'ɨ̯ɜj';
      break;
    // 止攝 (Col H + 2026 L21 video)
    case '支':
      if (isA) fin = hekou ? 'ɥe' : 'je';
      else fin = hekou ? 'ʏ̯e' : 'ɪ̯e';
      break;
    case '脂':
      if (deng === '四') {
        fin = 'i';
      } else if (hekou) {
        fin = isA ? 'ɥi' : 'ʏ̯i';
      } else if (lei === 'A') {
        fin = 'ji';
      } else if (lei === null && isAcuteA) {
        fin = 'i';
      } else {
        fin = 'ɪ̯i';
      }
      break;
    case '之': fin = 'ɨ'; break;
    case '微': fin = hekou ? 'ʉɪ̯' : 'ɨɪ̯'; break;
    // 效攝 (Col H)
    case '豪': fin = 'ɔʊ̯'; break;
    case '肴': fin = 'ɯ̯aʊ̯'; break;
    case '宵': fin = isA ? 'jɛʊ̯' : 'ɪ̯ɛʊ̯'; break;
    case '蕭': fin = 'eʊ̯'; break;
    // 流攝 (Col H + L19)
    case '侯': fin = 'u'; break;
    case '尤': fin = 'ɨ̯ʉ'; break;
    case '幽': fin = lei === 'A' ? 'jiʊ̯' : 'ɪʊ̯'; break;
    // 咸攝 (Col H)
    case '談': fin = 'ɑm'; break;
    case '覃': fin = 'ʌm'; break;
    case '銜': fin = 'ɯ̯am'; break;
    case '咸': fin = 'ɯ̯ɛm'; break;
    case '嚴': fin = hekou ? 'ʉ̯ɐm' : 'ɨ̯ɐm'; break;
    case '凡': fin = 'ʉ̯ɐm'; break;
    case '鹽': fin = isA ? 'jɛm' : 'ɪ̯ɛm'; break;
    case '添': fin = 'em'; break;
    // 深攝 (Col H)
    case '侵': fin = isA ? 'im' : 'ɪm'; break;
    // 山攝 (Col H + L19 元 ɨ̯ɜn/ʉ̯ɜn)
    case '寒': fin = hekou ? 'wɑn' : 'ɑn'; break;
    case '刪': fin = hekou ? 'u̯an' : 'ɯ̯an'; break;
    case '山': fin = hekou ? 'u̯ɛn' : 'ɯ̯ɛn'; break;
    case '元': fin = hekou ? 'ʉ̯ɜn' : 'ɨ̯ɜn'; break;
    case '仙':
      if (isA) fin = hekou ? 'ɥɛn' : 'jɛn';
      else fin = hekou ? 'ʏ̯ɛn' : 'ɪ̯ɛn';
      break;
    case '先': fin = hekou ? 'wen' : 'en'; break;
    // 臻攝 (Col H + L19 + 2026 L20)
    case '痕': fin = 'ɤn'; break;
    case '魂': fin = 'won'; break;
    case '臻': fin = 'ɨn'; break;
    case '真':
      if (hekou) {
        const isZhun = lei === 'A' || (lei === null && !isZhuang);
        fin = isZhun ? 'yn' : 'ʏ̯ɪn';
      } else if (lei === 'A') {
        fin = 'jin';
      } else if (lei === null && isAcuteA) {
        fin = 'in';
      } else {
        fin = 'ɪn';
      }
      break;
    case '殷': fin = 'ɨn'; break;
    case '文': fin = 'ʉn'; break;
    // 宕攝 (Col H + L19 3C onglide)
    case '唐': fin = hekou ? 'wɑŋ' : 'ɑŋ'; break;
    case '陽': fin = hekou ? 'ʉ̯ɑŋ' : 'ɨ̯ɑŋ'; break;
    // 梗攝 (spoken -ŋ/-k̚ per L10/L11/L19/L22 videos)
    case '耕': fin = hekou ? 'u̯ɛŋ' : 'ɯ̯ɛŋ'; break;
    case '庚':
      if (deng === '二') fin = hekou ? 'u̯aŋ' : 'ɯ̯aŋ';
      else fin = hekou ? 'ʏ̯ɛŋ' : 'ɪ̯ɛŋ';
      break;
    case '清': fin = hekou ? 'ɥɛŋ' : 'jɛŋ'; break;
    case '青': fin = hekou ? 'weŋ' : 'eŋ'; break;
    // 曾攝 (Col H: 蒸 3B ɨ̯ɯŋ, 蒸 3C ɪ̯ɯŋ, 職合 ʉ̯ɯk)
    case '登': fin = hekou ? 'wɤŋ' : 'ɤŋ'; break;
    case '蒸': fin = hekou ? 'ʉ̯ɯŋ' : (lei === 'C' ? 'ɪ̯ɯŋ' : 'ɨ̯ɯŋ'); break;
    // 通攝 (Col H)
    case '冬': fin = 'uŋ'; break;
    case '東': fin = deng === '一' ? 'ʊŋ' : 'ɨ̯ʊŋ'; break;
    case '鍾': fin = 'ʉ̯oŋ'; break;
    // 江攝 (Col H)
    case '江': fin = 'ɯ̯ɔŋ'; break;
    default:
      throw new Error(`Unmapped Polyhedron 2022 rime: ${pos.描述}`);
  }
  return coalescePolyInitialFinal(init, fin, pos, '2022');
}

// ---------------------------------------------------------------------------
// 3. Tone normalization + entering coda unreleased formatting
// ---------------------------------------------------------------------------
const TONE_8 = {
  clear: { 平: '˦', 上: '˦˥', 去: '˦˩', 入: '˦' },
  voiced: { 平: '˨', 上: '˨˥', 去: '˨˩', 入: '˨' },
};

// Polyhedron L19 (2023–2026) updated tones: mid-low 平, high short 上, falling 去, short 入
const TONE_POLY_2022 = {
  clear: { 平: '˧', 上: '˥', 去: '˦˩', 入: '˧' },
  voiced: { 平: '˨', 上: '˦', 去: '˨˩', 入: '˨' },
};

function tone8For(pos) {
  const isFullVoiced = pos.屬於('全濁');
  return (isFullVoiced ? TONE_8.voiced : TONE_8.clear)[pos.聲];
}

function tonePoly2022For(pos) {
  const isFullVoiced = pos.屬於('全濁');
  return (isFullVoiced ? TONE_POLY_2022.voiced : TONE_POLY_2022.clear)[pos.聲];
}

function finalizeEnteringCoda(bare, pos) {
  if (pos.聲 !== '入') return bare;
  return bare.replace(/([ptkq])(?![\u031a̚])$/u, '$1̚');
}

function normalizeIpaBase(s) {
  return s.replaceAll('g', 'ɡ').normalize('NFC');
}

// Matched dynamically by Guangyun fanqie/description so position IDs never drift
const CLASSICAL_PRIMARY_SPEC_OVERRIDES = {
  之: '止而',
  不: '分勿',
  爲: '薳支',
  為: '薳支',
  於: '央居',
  與: '余呂',
  其: '渠之',
  也: '羊者',
  矣: '于紀',
  焉: '有乾',
  哉: '祖才',
  行: '戶庚',
  長: '直良',
  樂: '盧各',
  重: '直隴',
  說: '失爇',
  朝: '陟遙',
  見: '古電',
  傳: '直攣',
  相: '息良',
  將: '即良',
  使: '疎士',
  從: '疾容',
  數: '色句',
  度: '徒故',
  率: '所律',
  降: '古巷',
  解: '佳買',
  覺: '古岳',
  識: '賞職',
  少: '書沼',
  好: '呼晧',
  惡: '烏各',
  王: '雨方',
  冠: '古丸',
  衣: '於希',
  食: '乘力',
  飲: '於錦',
  雨: '王矩',
  中: '陟弓',
  正: '之盛',
  間: '古閑',
  閒: '古閑',
  空: '苦紅',
  當: '都郎',
  應: '於陵',
  興: '虛陵',
  盛: '承正',
  乘: '食陵',
  勝: '詩證',
  過: '古臥',
  難: '那干',
  易: '羊益',
  觀: '古丸',
  望: '武方',
  思: '息兹',
  遠: '雲阮',
  近: '其謹',
  先: '蘇前',
  後: '胡口',
  上: '時掌',
  下: '胡雅',
  雲: '王分',
  云: '王分',
};

const ORTHOGRAPHIC_ALIASES = {
  間: '閒',
  间: '閒',
  眞: '真',
  衞: '衛',
  着: '著',
  説: '說',
};

// Verified Song-edition (澤存堂) Guangyun orthodox/variant headwords strictly attested in 廣韻.csv.
// Either explicitly noted in Guangyun glosses ("亦作/俗作/或作/今作") or exact Song orthodox glyphs
// missing from OpenCC ST/TS/HK/TW tables. Optional `fanqies` pins/filters multi-reading headwords.
const SONG_GUANGYUN_VARIANTS = {
  // Part A: Explicitly attested in Guangyun glosses
  韓: { canon: '𩏑' },
  罕: { canon: '䍐' },
  票: { canon: '𤐫' },
  享: { canon: '亯' },
  烹: { canon: '亨', fanqies: ['撫庚'], exactSubset: true },
  壟: { canon: '壠' },
  孿: { canon: '㝈' },
  冪: { canon: '幎' },
  幂: { canon: '幎' },
  摹: { canon: '摸', fanqies: ['莫胡'] },
  裙: { canon: '裠' },
  冗: { canon: '宂' },
  腮: { canon: '顋' },
  叄: { canon: '參', fanqies: ['蘇甘', '倉含'], exactSubset: true },
  叁: { canon: '參', fanqies: ['蘇甘', '倉含'], exactSubset: true },
  屜: { canon: '𡲕' },
  嗅: { canon: '齅' },
  耗: { canon: '秏', fanqies: ['呼到'], exactSubset: true },
  狠: { canon: '很' },
  勾: { canon: '句', fanqies: ['古侯', '古候'], exactSubset: true },
  鱉: { canon: '鼈' },
  歹: { canon: '歺' },
  嘿: { canon: '默' },
  撇: { canon: '撆' },
  蠕: { canon: '蝡' },
  拽: { canon: '抴', fanqies: ['羊列', '餘制'] },
  // Part B: Song-edition Guangyun orthodox headwords
  劍: { canon: '劒' },
  魂: { canon: '䰟' },
  倘: { canon: '儻', fanqies: ['他朗', '他浪'] },
  你: { canon: '伱' },
  胸: { canon: '胷' },
  窗: { canon: '窓' },
  鞍: { canon: '鞌' },
  擦: { canon: '攃', fanqies: ['七曷', '桑割'] },
  扯: { canon: '撦' },
  撐: { canon: '橕' },
  櫥: { canon: '幮' },
  磁: { canon: '礠' },
  匆: { canon: '忩' },
  蒂: { canon: '蔕' },
  懂: { canon: '𢤦' },
  扼: { canon: '搤' },
  概: { canon: '槩' },
  糕: { canon: '餻' },
  稿: { canon: '稾', fanqies: ['古老'] },
  蛔: { canon: '蚘' },
  廄: { canon: '廏' },
  殼: { canon: '㱿' },
  褲: { canon: '袴' },
  辣: { canon: '辢' },
  聯: { canon: '聮' },
  琉: { canon: '瑠' },
  玫: { canon: '玟' },
  奶: { canon: '嬭', fanqies: ['奴蟹', '奴禮'] },
  孽: { canon: '孼' },
  糯: { canon: '稬', fanqies: ['乃臥', '奴亂', '乃管'] },
  刨: { canon: '鉋' },
  胚: { canon: '肧', fanqies: ['芳杯', '匹尤'] },
  騙: { canon: '騗' },
  鍬: { canon: '鍫' },
  熔: { canon: '鎔' },
  撒: { canon: '摋' },
  柿: { canon: '柹' },
  挖: { canon: '穵', fanqies: ['烏八', '烏黠'] },
  餵: { canon: '餧', fanqies: ['於僞'], exactSubset: true },
  喂: { canon: '餧', fanqies: ['於僞'], exactSubset: true },
  瘟: { canon: '殟', fanqies: ['烏渾', '烏沒'] },
  晰: { canon: '皙' },
  婿: { canon: '壻' },
  匝: { canon: '帀' },
  嶄: { canon: '嶃', fanqies: ['士減', '鋤（鉏）銜'] },
  肇: { canon: '肈' },
  幀: { canon: '㡧' },
  咒: { canon: '呪' },
  煮: { canon: '煑' },
  磚: { canon: '甎' },
  賺: { canon: '𧸖' },
  籽: { canon: '秄' },
  棕: { canon: '椶' },
};

// ---------------------------------------------------------------------------
// 5. Helpers to load files and parse OpenCC + Rime dictionaries
// ---------------------------------------------------------------------------
function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuote = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuote = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function cleanGuangyunHead(rawHead, headNote) {
  if (headNote && headNote.includes('當刪')) return [];
  const trimmed = (rawHead || '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('｛') && trimmed.endsWith('｝')) return [];
  // Pattern `A〈B〉` -> prefer B (corrected standard char), plus A only if not identical
  const m = /^(\S)〈(\S)〉$/u.exec(trimmed);
  if (m) return [m[2]];
  // Fallback: single codepoint only
  const chars = Array.from(trimmed);
  return chars.length === 1 ? chars : [];
}

function loadOpenCcMap(filePath) {
  const map = new Map();
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith('#') || !line.includes('\t')) continue;
    const [k, vRaw] = line.split('\t');
    const cands = vRaw.trim().split(/\s+/).filter(Boolean);
    if (k && cands.length) map.set(k.trim(), cands);
  }
  return map;
}

function gzipWrite(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  fs.writeFileSync(filePath, buf);
  return {
    bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

// ---------------------------------------------------------------------------
// 6. Main build pipeline
// ---------------------------------------------------------------------------
function main() {
  console.log('[mc-qieyun-build] Loading Guangyun CSV and upstream derivers...');
  const gyLines = fs.readFileSync(path.join(UPSTREAM_DIR, 'nk2028__tshet-uinh-data', '廣韻.csv'), 'utf8')
    .trim().split(/\r?\n/).slice(1).map(parseCsvLine);

  const loadDeriver = (rel) => {
    const src = fs.readFileSync(path.join(UPSTREAM_DIR, rel), 'utf8');
    return new Tools.推導方案(new Function('選項', '音韻地位', '字頭', src));
  };

  const fnUnt = loadDeriver('nk2028__tshet-uinh-examples/unt.js')({
    '聲調記號': '˦,˦˥,˦˩,˦,˨,˨˥,˨˩,˨',
    '字母有降部時的RTR': '\u0319',
  });
  const fnMsoeg = loadDeriver('nk2028__tshet-uinh-examples/msoeg_v8.js')({
    '音標體系': '國際音標',
    'r化元音記號': '\u02DE',
    '通江宕攝韻尾': 'ɴ/q',
    '聲調記號': '上ʔ 去h',
  });
  const fnPan = loadDeriver('nk2028__tshet-uinh-examples/panwuyun.js')({
    '聲調記號': '五度符號',
  });
  const fnWang = loadDeriver('nk2028__tshet-uinh-examples/wangli.js')({
    '音標體系': '國際音標（通用）',
    '聲調記法': '不標',
  });
  const fnKarl = loadDeriver('nk2028__tshet-uinh-examples/karlgren.js')({
    '音標體系': '國際音標（通用）',
    '聲調記號': '不標',
    '濁送氣': 'ʱ',
  });
  const fnPoly = loadDeriver('nk2028__obsolete-romanizations-examples/polyhedron.js')();
  const fnTupa = loadDeriver('nk2028__tshet-uinh-examples/tupa.js')();
  const fnHighTang = loadDeriver('nk2028__tshet-uinh-examples/high_tang.js')({
    '聲調': '五度符號',
  });
  const fnMidTang = loadDeriver('nk2028__tshet-uinh-examples/mid_tang.js')({
    '聲調': '五度符號',
  });
  const fnNSong = loadDeriver('nk2028__tshet-uinh-examples/n_song.js')({
    '顯示': '表層',
    '聲調': '五度符號',
  });
  const fnMongolIpa = loadDeriver('nk2028__tshet-uinh-examples/mongol.js')({
    '顯示': 'unt 2023 擬音 ⭐',
  });
  const fnMongolPhags = loadDeriver('nk2028__tshet-uinh-examples/mongol.js')({
    '顯示': '八思巴字',
  });
  const fnZhongyuan = loadDeriver('nk2028__tshet-uinh-examples/zhongyuan.js')({
    '顯示': '音值（unt, 2021）',
    '標記古入聲字': false,
  });
  const fnOnpIpa = loadDeriver('nk2028__tshet-uinh-examples/onp.js')({
    '注音符號': false,
    '聲調': '調值符號（趙元任）',
    '喉塞': true,
  });
  const fnOnpZhuyin = loadDeriver('nk2028__tshet-uinh-examples/onp.js')({
    '注音符號': true,
    '注音符號省略陰平調號': false,
  });

  // Collect canonical positions + split synthetic sub-pos_ids if polyhedron is lexically head-sensitive
  const positions = new Map(); // pos_id -> { posId, desc, fanqie, pos, head }
  const charPosList = new Map(); // tradChar -> Set(posId)
  const syntheticCache = new Map(); // `${xid}:${kox}` -> posId

  for (const row of gyLines) {
    const [xid, , , desc, fanqie, , rawHead, headNote] = row;
    const heads = cleanGuangyunHead(rawHead, headNote);
    if (!heads.length) continue;
    const head = heads[0];
    const pos = TshetUinh.音韻地位.from描述(desc);
    const kox = fnPoly(pos, head);

    let posId = xid;
    if (!positions.has(xid)) {
      positions.set(xid, { posId: xid, desc, fanqie, pos, head });
      syntheticCache.set(`${xid}:${kox}`, xid);
    } else {
      const existing = positions.get(xid);
      const existingKox = fnPoly(existing.pos, existing.head);
      if (kox !== existingKox) {
        const synKey = `${xid}:${kox}`;
        if (!syntheticCache.has(synKey)) {
          posId = `${xid}a`;
          while (positions.has(posId)) posId += 'a';
          positions.set(posId, { posId, desc, fanqie, pos, head });
          syntheticCache.set(synKey, posId);
        } else {
          posId = syntheticCache.get(synKey);
        }
      }
    }

    if (!charPosList.has(head)) charPosList.set(head, new Set());
    charPosList.get(head).add(posId);
  }

  console.log(`[mc-qieyun-build] Parsed ${positions.size} positions covering ${charPosList.size} Guangyun Traditional characters.`);

  // Verify Zhengzhang 100% against cached Wiktionary Module:ltc-pron/data
  const wiktLua = fs.readFileSync(path.join(VERIFY_DIR, 'Module_ltc-pron_data.lua'), 'utf8');
  const fcStart = wiktLua.indexOf('data.finalConv');
  const parseLuaSub = (src) => {
    const out = {};
    const re = /\[(\d+)\]\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(src))) out[Number(m[1])] = m[2];
    return out;
  };
  const wiktInitSrc = /\["Zhengzhang"\]\s*=\s*\{([\s\S]*?)\n\t\},/.exec(wiktLua)[1];
  const wiktFinSrc = /\["Zhengzhang"\]\s*=\s*\{([\s\S]*?)\n\t\},/.exec(wiktLua.slice(fcStart))[1];
  const wiktInit = parseLuaSub(wiktInitSrc);
  const wiktFin = parseLuaSub(wiktFinSrc);

  let zzDiffs = 0;
  for (const p of positions.values()) {
    const { initIdx, finIdx } = mapPosToZhengzhangIndices(p.pos);
    const ours = deriveZhengzhangBare(p.pos);
    const wikt = (wiktInit[initIdx] + wiktFin[finIdx]).replace(/[\u0361\u035C]/gu, '');
    if (ours !== wikt) {
      if (zzDiffs < 10) console.error('ZZ DIFF', p.posId, p.desc, ours, 'vs wikt:', wikt);
      zzDiffs++;
    }
  }
  if (zzDiffs > 0) throw new Error(`Zhengzhang Wiktionary diff assertion failed with ${zzDiffs} mismatches!`);
  console.log(`[mc-qieyun-build] Zhengzhang 38x160 verified 100% (0 mismatches across all ${positions.size} positions vs Wiktionary Module:ltc-pron/data).`);

  // Derive all 14 Qieyun-derived schemes for each position
  const schemeRows = {
    unt: [], msoeg: [], polyhedron: [], 'polyhedron-2014': [], zhengzhang: [], panwuyun: [], wangli: [], karlgren: [],
    'high-tang': [], 'mid-tang': [], 'n-song': [], mongol: [], zhongyuan: [], onp: [],
  };
  const posTupa = new Map();

  const normalizeSingleLineAlts = (raw) =>
    String(raw ?? '')
      .split(/\r?\n/u)
      .map((s) => s.trim())
      .filter(Boolean);

  const finalizePostQieyunEntering = (s, pos) => {
    const clean = normalizeIpaBase(s);
    return pos.聲 === '入' ? clean.replace(/([ptkq])([˥˦˧˨˩]+)$/u, '$1̚$2') : clean;
  };

  const normalizeZhongyuanReading = (s) =>
    normalizeIpaBase(s)
      .replaceAll('¹', '˧')
      .replaceAll('²', '˧˥')
      .replaceAll('³', '˨˩˦')
      .replaceAll('⁴', '˥˩');

  for (const { posId, pos, head } of positions.values()) {
    const t8 = tone8For(pos);
    posTupa.set(posId, fnTupa(pos, head));

    // 1. unt (2026 Diachronica with 8-tone Chao pitch marks)
    const untRaw = normalizeIpaBase(fnUnt(pos, head));
    const untIpa = pos.聲 === '入'
      ? untRaw.replace(/([ptkq])([˦˨])$/u, '$1̚$2')
      : untRaw;
    schemeRows.unt.push([posId, untIpa, '']);

    // 2. msoeg (V8 IPA, strip ʔ/h for synthesis + preserve raw 上ʔ去h in extra_note)
    const msoegRaw = normalizeIpaBase(fnMsoeg(pos, head));
    let msoegBare = msoegRaw;
    let msoegNote = '';
    if (pos.聲 === '上' && msoegRaw.endsWith('ʔ')) {
      msoegBare = msoegRaw.slice(0, -1);
      msoegNote = `原生：${msoegRaw}`;
    } else if (pos.聲 === '去' && msoegRaw.endsWith('h')) {
      msoegBare = msoegRaw.slice(0, -1);
      msoegNote = `原生：${msoegRaw}`;
    }
    const msoegIpa = finalizeEnteringCoda(msoegBare, pos) + t8;
    schemeRows.msoeg.push([posId, msoegIpa, msoegNote]);

    // 3a. polyhedron (2022 Col H + L19–L22 tutorial latest IPA + Kox-yonh romanization in extra_note)
    const koxRaw = fnPoly(pos, head);
    const poly2022Bare = normalizeIpaBase(derivePolyhedron2022Bare(pos, head));
    const poly2022Ipa = finalizeEnteringCoda(poly2022Bare, pos) + tonePoly2022For(pos);
    schemeRows.polyhedron.push([posId, poly2022Ipa, `古韻羅馬字：${koxRaw}`]);

    // 3b. polyhedron-2014 (2014 Col G + early L01–L18 tutorial IPA + Kox-yonh romanization in extra_note)
    const poly2014Bare = normalizeIpaBase(derivePolyhedron2014Bare(pos, head));
    const poly2014Ipa = finalizeEnteringCoda(poly2014Bare, pos) + t8;
    schemeRows['polyhedron-2014'].push([posId, poly2014Ipa, `古韻羅馬字：${koxRaw}`]);

    // 4. zhengzhang (38x160 + 8-tone Chao pitch marks)
    const zzBare = normalizeIpaBase(deriveZhengzhangBare(pos));
    const zzIpa = finalizeEnteringCoda(zzBare, pos) + t8;
    schemeRows.zhengzhang.push([posId, zzIpa, '']);

    // 5. panwuyun (2023 《漢語古音手冊》, 4-tone Chao pitch marks 平˧ 上˧˥ 去˥˩ 入˧)
    let panRaw = normalizeIpaBase(fnPan(pos, head)).replaceAll('\uA70A', '˧');
    if (pos.聲 === '入') panRaw = panRaw.replace(/([ptk])˧$/u, '$1̚˧');
    schemeRows.panwuyun.push([posId, panRaw, '']);

    // 6. wangli (《漢語史稿》 + 8-tone Chao pitch marks)
    const wangBare = normalizeIpaBase(fnWang(pos, head));
    const wangIpa = finalizeEnteringCoda(wangBare, pos) + t8;
    schemeRows.wangli.push([posId, wangIpa, '']);

    // 7. karlgren (GSR late + 8-tone Chao pitch marks)
    const karlBare = normalizeIpaBase(fnKarl(pos, head));
    const karlIpa = finalizeEnteringCoda(karlBare, pos) + t8;
    schemeRows.karlgren.push([posId, karlIpa, '']);

    // 8-10. High Tang / Mid Tang / Northern Song (unt)
    schemeRows['high-tang'].push([posId, finalizePostQieyunEntering(fnHighTang(pos, head), pos), '']);
    schemeRows['mid-tang'].push([posId, finalizePostQieyunEntering(fnMidTang(pos, head), pos), '']);
    schemeRows['n-song'].push([posId, finalizePostQieyunEntering(fnNSong(pos, head), pos), '']);

    // 11. Mongol / Menggu Ziyun (unt 2023 IPA, untoned; Phags-pa script preserved in extra_note)
    const mongolList = [...new Set(normalizeSingleLineAlts(fnMongolIpa(pos, head)).map(normalizeIpaBase))];
    const phagsList = [...new Set(normalizeSingleLineAlts(fnMongolPhags(pos, head)))];
    const mongolNotes = [];
    if (phagsList.length) mongolNotes.push(`八思巴字：${phagsList.join(' / ')}`);
    if (mongolList.length > 1) mongolNotes.push(`又讀：${mongolList.slice(1).join(' / ')}`);
    schemeRows.mongol.push([posId, mongolList[0] ?? '', mongolNotes.join('；')]);

    // 12. Zhongyuan Yinyun (unt 2021 phonetic value + Early Mandarin 4-tone values)
    const zyNormList = [...new Set(normalizeSingleLineAlts(fnZhongyuan(pos, head)).map(normalizeZhongyuanReading))];
    const zyNote = zyNormList.length > 1 ? `又讀：${zyNormList.slice(1).join(' / ')}` : '';
    schemeRows.zhongyuan.push([posId, zyNormList[0] ?? '', zyNote]);

    // 13. Old National Pronunciation (onp.js Chao 5-level IPA + Zhuyin in extra_note; `ʔ` glottal coda has no oral release `̚`)
    const onpList = [...new Set(normalizeSingleLineAlts(fnOnpIpa(pos, head)).map(normalizeIpaBase))];
    const zhuyinList = [...new Set(normalizeSingleLineAlts(fnOnpZhuyin(pos, head)))];
    const onpNotes = [];
    if (zhuyinList.length) onpNotes.push(`注音：${zhuyinList.join(' / ')}`);
    if (onpList.length > 1) onpNotes.push(`又讀：${onpList.slice(1).join(' / ')}`);
    schemeRows.onp.push([posId, onpList[0] ?? '', onpNotes.join('；')]);
  }

  // Parse rime-tupa weights for ranking polyphones
  const tupaWeights = new Map(); // char -> Map<tupaSyl, maxWeight>
  const tupaLines = fs.readFileSync(path.join(UPSTREAM_DIR, 'nk2028__rime-tupa', 'tupa.dict.yaml'), 'utf8').split(/\r?\n/);
  for (const line of tupaLines) {
    if (!line || line.startsWith('#') || !line.includes('\t')) continue;
    const [ch, syl, wtStr] = line.split('\t');
    const wt = wtStr && wtStr.endsWith('%') ? parseFloat(wtStr) : 100;
    if (!tupaWeights.has(ch)) tupaWeights.set(ch, new Map());
    const prev = tupaWeights.get(ch).get(syl) ?? -1;
    if (wt > prev) tupaWeights.get(ch).set(syl, wt);
  }

  const CLASSICAL_PRIMARY_POS_OVERRIDES = {};
  for (const [ch, targetFanqie] of Object.entries(CLASSICAL_PRIMARY_SPEC_OVERRIDES)) {
    const pids = charPosList.get(ch);
    if (!pids) continue;
    const hit = [...pids].find((pid) => positions.get(pid)?.fanqie === targetFanqie);
    if (!hit) {
      throw new Error(`Primary override fanqie "${targetFanqie}" not found for char "${ch}" in [${[...pids].map(p => positions.get(p)?.fanqie).join(',')}]`);
    }
    CLASSICAL_PRIMARY_POS_OVERRIDES[ch] = hit;
  }

  const sortPosIdsForChar = (ch, rawPosIds) => {
    const list = [...rawPosIds];
    const overridePos = CLASSICAL_PRIMARY_POS_OVERRIDES[ch];
    const wtMap = tupaWeights.get(ch);
    return list.sort((a, b) => {
      if (a === overridePos) return -1;
      if (b === overridePos) return 1;
      const wa = wtMap?.get(posTupa.get(a)) ?? -1;
      const wb = wtMap?.get(posTupa.get(b)) ?? -1;
      if (wa !== wb) return wb - wa;
      return parseInt(a, 10) - parseInt(b, 10);
    });
  };

  const tradCharRows = new Map(); // char -> { tradOrigin, posIds }
  for (const [ch, rawSet] of charPosList.entries()) {
    const sorted = sortPosIdsForChar(ch, rawSet);
    tradCharRows.set(ch, { tradOrigin: ch, posIds: sorted });
  }
  // Link modern-Traditional orthographic variants & Song-edition Guangyun headwords BEFORE OpenCC expansion
  for (const [alias, canon] of Object.entries(ORTHOGRAPHIC_ALIASES)) {
    if (!tradCharRows.has(alias) && tradCharRows.has(canon)) {
      const base = tradCharRows.get(canon);
      tradCharRows.set(alias, { tradOrigin: base.tradOrigin, posIds: [...base.posIds] });
      if (!CLASSICAL_PRIMARY_POS_OVERRIDES[alias] && CLASSICAL_PRIMARY_POS_OVERRIDES[canon]) {
        CLASSICAL_PRIMARY_POS_OVERRIDES[alias] = CLASSICAL_PRIMARY_POS_OVERRIDES[canon];
      }
    }
  }
  for (const [alias, spec] of Object.entries(SONG_GUANGYUN_VARIANTS)) {
    if (tradCharRows.has(alias)) continue;
    const base = tradCharRows.get(spec.canon);
    if (!base) continue;
    let chosenPosIds = [...base.posIds];
    if (spec.fanqies && spec.fanqies.length) {
      const preferred = [];
      for (const fq of spec.fanqies) {
        const hit = base.posIds.find((pid) => positions.get(pid)?.fanqie === fq);
        if (hit && !preferred.includes(hit)) preferred.push(hit);
      }
      if (preferred.length) {
        chosenPosIds = spec.exactSubset
          ? preferred
          : [...preferred, ...base.posIds.filter((pid) => !preferred.includes(pid))];
      }
    }
    tradCharRows.set(alias, { tradOrigin: base.tradOrigin, posIds: chosenPosIds });
  }

  // OpenCC Simplified <-> Traditional & variant expansion
  const stMap = loadOpenCcMap(path.join(UPSTREAM_DIR, 'nk2028__opencc-data', 'data', 'STCharacters.txt'));
  const tsMap = loadOpenCcMap(path.join(UPSTREAM_DIR, 'nk2028__opencc-data', 'data', 'TSCharacters.txt'));
  const tsExtMap = loadOpenCcMap(path.join(UPSTREAM_DIR, 'nk2028__opencc-data', 'data', 'TSCharactersExt.txt'));
  for (const [k, v] of tsExtMap) {
    if (!tsMap.has(k)) tsMap.set(k, v);
  }
  const hkVar = loadOpenCcMap(path.join(UPSTREAM_DIR, 'nk2028__opencc-data', 'data', 'HKVariants.txt'));
  const twVar = loadOpenCcMap(path.join(UPSTREAM_DIR, 'nk2028__opencc-data', 'data', 'TWVariants.txt'));

  // 0) Bidirectional HK/TW regional variants BEFORE ST/TS expansion so Simplified forms inherit too
  for (const varMap of [hkVar, twVar]) {
    for (const [canon, vars] of varMap.entries()) {
      if (tradCharRows.has(canon)) {
        for (const v of vars) {
          if (v !== canon && Array.from(v).length === 1 && !tradCharRows.has(v)) {
            tradCharRows.set(v, { tradOrigin: tradCharRows.get(canon).tradOrigin, posIds: [...tradCharRows.get(canon).posIds] });
          }
        }
      } else {
        const existingVar = vars.find((v) => Array.from(v).length === 1 && tradCharRows.has(v));
        if (existingVar && Array.from(canon).length === 1) {
          tradCharRows.set(canon, { tradOrigin: tradCharRows.get(existingVar).tradOrigin, posIds: [...tradCharRows.get(existingVar).posIds] });
        }
      }
    }
  }

  const allCharRows = new Map(tradCharRows);
  // 1) Expand Simplified -> Traditional from STCharacters
  for (const [simp, tradCands] of stMap.entries()) {
    const validTrads = tradCands.filter((t) => tradCharRows.has(t));
    if (!validTrads.length) continue;
    const mergedPos = [];
    const seenPos = new Set();
    const existing = allCharRows.get(simp);
    const override =
      CLASSICAL_PRIMARY_POS_OVERRIDES[simp] ??
      validTrads.map((t) => CLASSICAL_PRIMARY_POS_OVERRIDES[t]).find(Boolean);
    if (override && !seenPos.has(override)) {
      mergedPos.push(override);
      seenPos.add(override);
    }
    if (existing) {
      for (const pid of existing.posIds) {
        if (!seenPos.has(pid)) {
          mergedPos.push(pid);
          seenPos.add(pid);
        }
      }
    }
    for (const t of validTrads) {
      for (const pid of tradCharRows.get(t).posIds) {
        if (!seenPos.has(pid)) {
          mergedPos.push(pid);
          seenPos.add(pid);
        }
      }
    }
    const origins = [...new Set([...(existing ? [existing.tradOrigin] : []), ...validTrads.map((t) => tradCharRows.get(t).tradOrigin)])];
    allCharRows.set(simp, { tradOrigin: origins.join('/'), posIds: mergedPos });
  }
  // Resolve Simplified override for chars (e.g. 云/为) if primary override exists
  for (const [ch, targetFanqie] of Object.entries(CLASSICAL_PRIMARY_SPEC_OVERRIDES)) {
    const row = allCharRows.get(ch);
    if (!row) continue;
    const hit = row.posIds.find((pid) => positions.get(pid)?.fanqie === targetFanqie);
    if (hit && row.posIds[0] !== hit) {
      row.posIds = [hit, ...row.posIds.filter((pid) => pid !== hit)];
    }
  }
  // 2) Catch any Traditional -> Simplified entries from TSCharacters not covered by STCharacters
  for (const [trad, simpCands] of tsMap.entries()) {
    if (!tradCharRows.has(trad)) continue;
    for (const simp of simpCands) {
      if (simp === trad || Array.from(simp).length !== 1) continue;
      if (!allCharRows.has(simp)) {
        allCharRows.set(simp, { tradOrigin: tradCharRows.get(trad).tradOrigin, posIds: [...tradCharRows.get(trad).posIds] });
      }
    }
  }
  // 3) Back-expand missing sibling standard Traditional forms (e.g. 垻->坝->壩, 鍊->炼->煉)
  for (const [simp, tradCands] of stMap.entries()) {
    const simpRow = allCharRows.get(simp);
    if (!simpRow) continue;
    // Only back-expand when simplified maps to a single primary Traditional headword or all missing siblings share the same unique origin
    const existingTrads = tradCands.filter((t) => tradCharRows.has(t));
    if (existingTrads.length === 0 && tradCands.length === 1 && Array.from(tradCands[0]).length === 1 && !allCharRows.has(tradCands[0])) {
      allCharRows.set(tradCands[0], { tradOrigin: simpRow.tradOrigin, posIds: [...simpRow.posIds] });
    }
  }
  // 4) Final bidirectional pass on HK/TW variants against allCharRows
  for (const varMap of [hkVar, twVar]) {
    for (const [canon, vars] of varMap.entries()) {
      if (allCharRows.has(canon)) {
        for (const v of vars) {
          if (v !== canon && Array.from(v).length === 1 && !allCharRows.has(v)) {
            allCharRows.set(v, { tradOrigin: allCharRows.get(canon).tradOrigin, posIds: [...allCharRows.get(canon).posIds] });
          }
        }
      } else {
        const existingVar = vars.find((v) => Array.from(v).length === 1 && allCharRows.has(v));
        if (existingVar && Array.from(canon).length === 1) {
          allCharRows.set(canon, { tradOrigin: allCharRows.get(existingVar).tradOrigin, posIds: [...allCharRows.get(existingVar).posIds] });
        }
      }
    }
  }

  console.log(`[mc-qieyun-build] Total character lookup keys (Traditional + Simplified + variants): ${allCharRows.size}`);

  // Build disambiguation words.tsv.gz from tupa.words.dict.yaml (emit ONLY when word overrides >= 1 polyphone's primary pos)
  const wordEntries = new Map(); // word -> pos_ids[]
  const tupaWords = fs.readFileSync(path.join(UPSTREAM_DIR, 'nk2028__rime-tupa', 'tupa.words.dict.yaml'), 'utf8').split(/\r?\n/);

  // Map Trad word -> Simp word conservatively where unique 1-char TS mapping exists
  const tsSingle = new Map();
  for (const [t, sc] of tsMap.entries()) {
    if (sc[0] && Array.from(sc[0]).length === 1) tsSingle.set(t, sc[0]);
  }

  for (const line of tupaWords) {
    if (!line || line.startsWith('#') || !line.includes('\t')) continue;
    const [word, sylRaw] = line.split('\t');
    const wChars = Array.from(word.trim());
    const syls = sylRaw.trim().split(/\s+/);
    if (wChars.length < 2 || wChars.length !== syls.length) continue;

    const resolvedPosIds = [];
    let ok = true;
    let differsFromPrimary = false;
    for (let i = 0; i < wChars.length; i++) {
      const ch = wChars[i];
      const syl = syls[i];
      const charInfo = allCharRows.get(ch);
      if (!charInfo) { ok = false; break; }
      const matchPid = charInfo.posIds.find((pid) => posTupa.get(pid) === syl);
      if (!matchPid) { ok = false; break; }
      resolvedPosIds.push(matchPid);
      if (charInfo.posIds.length > 1 && matchPid !== charInfo.posIds[0]) differsFromPrimary = true;
    }
    if (!ok || !differsFromPrimary) continue;
    if (!wordEntries.has(word)) wordEntries.set(word, resolvedPosIds);

    const simpWord = wChars.map((c) => tsSingle.get(c) ?? c).join('');
    if (simpWord !== word && !wordEntries.has(simpWord)) {
      // Only add simpWord when every character maps cleanly to its matched posId
      const simpChars = Array.from(simpWord);
      if (simpChars.every((c, idx) => allCharRows.get(c)?.posIds.includes(resolvedPosIds[idx]))) {
        wordEntries.set(simpWord, resolvedPosIds);
      }
    }
  }
  console.log(`[mc-qieyun-build] Emitting ${wordEntries.size} disambiguation words to words.tsv.gz.`);

  // Write compressed TSV files
  fs.mkdirSync(SCHEMES_DIR, { recursive: true });
  const filesMeta = {};

  const posTsv = ['pos_id\tdesc\tfanqie\tinitial\tfinal\tdivision\tkaihe\tchongniu\ttone\tqingzhuo'];
  for (const { posId, desc, fanqie, pos } of positions.values()) {
    posTsv.push([
      posId, desc, fanqie, pos.母, pos.韻, pos.等, pos.呼 ?? '', pos.類 ?? '', pos.聲, pos.清濁,
    ].join('\t'));
  }
  filesMeta['positions.tsv.gz'] = gzipWrite(path.join(OUT_DIR, 'positions.tsv.gz'), posTsv.join('\n'));

  const charsTsv = ['char\ttrad_origin\tpos_ids'];
  for (const [ch, info] of allCharRows.entries()) {
    charsTsv.push(`${ch}\t${info.tradOrigin}\t${info.posIds.join(',')}`);
  }
  filesMeta['chars.tsv.gz'] = gzipWrite(path.join(OUT_DIR, 'chars.tsv.gz'), charsTsv.join('\n'));

  const wordsTsv = ['word\tpos_ids'];
  for (const [w, pids] of wordEntries.entries()) {
    wordsTsv.push(`${w}\t${pids.join(',')}`);
  }
  filesMeta['words.tsv.gz'] = gzipWrite(path.join(OUT_DIR, 'words.tsv.gz'), wordsTsv.join('\n'));

  for (const [schemeId, rows] of Object.entries(schemeRows)) {
    const lines = ['pos_id\tipa\textra_note'];
    for (const [pid, ipa, note] of rows) {
      lines.push(`${pid}\t${ipa}\t${note}`);
    }
    filesMeta[`schemes/${schemeId}.tsv.gz`] = gzipWrite(path.join(SCHEMES_DIR, `${schemeId}.tsv.gz`), lines.join('\n'));
  }

  // -------------------------------------------------------------------------
  // 6b. Old Chinese & Later Han Chinese char-table schemes (CC BY 4.0)
  // -------------------------------------------------------------------------
  const CHAR_SCHEMES_DIR = path.join(OUT_DIR, 'char-schemes');
  const sanitizeTsvField = (v) => String(v ?? '').replace(/[\t\r\n]+/gu, ' ').trim();

  const finalizeCharSchemeStoppingCoda = (s) => s.replace(/([ptk])$/u, '$1̚');

  const expandCharTableWithOpenCc = (tradReadingsMap) => {
    const outMap = new Map();
    const pushDedup = (targetChar, tradOrigin, entry) => {
      if (!outMap.has(targetChar)) outMap.set(targetChar, []);
      const list = outMap.get(targetChar);
      if (!list.some((x) => x.ipa === entry.ipa)) {
        list.push({ tradOrigin, ipa: entry.ipa, desc: entry.desc, extraNote: entry.extraNote });
      }
    };
    for (const [ch, list] of tradReadingsMap.entries()) {
      for (const e of list) pushDedup(ch, ch, e);
    }
    for (const [alias, canon] of Object.entries(ORTHOGRAPHIC_ALIASES)) {
      if (!tradReadingsMap.has(alias) && tradReadingsMap.has(canon)) {
        for (const e of tradReadingsMap.get(canon)) pushDedup(alias, canon, e);
      }
    }
    for (const varMap of [hkVar, twVar]) {
      for (const [canon, vars] of varMap.entries()) {
        if (outMap.has(canon)) {
          const list = outMap.get(canon);
          for (const v of vars) {
            if (v !== canon && Array.from(v).length === 1 && !outMap.has(v)) {
              for (const e of list) pushDedup(v, e.tradOrigin, e);
            }
          }
        } else {
          const existingVar = vars.find((v) => Array.from(v).length === 1 && outMap.has(v));
          if (existingVar && Array.from(canon).length === 1) {
            for (const e of outMap.get(existingVar)) pushDedup(canon, e.tradOrigin, e);
          }
        }
      }
    }
    for (const [simp, tradCands] of stMap.entries()) {
      for (const t of tradCands) {
        const list = outMap.get(t) ?? tradReadingsMap.get(t);
        if (!list) continue;
        for (const e of list) pushDedup(simp, e.tradOrigin ?? t, e);
      }
    }
    for (const [trad, simpCands] of tsMap.entries()) {
      const list = outMap.get(trad) ?? tradReadingsMap.get(trad);
      if (!list) continue;
      for (const simp of simpCands) {
        if (simp === trad || Array.from(simp).length !== 1) continue;
        for (const e of list) pushDedup(simp, e.tradOrigin ?? trad, e);
      }
    }
    for (const varMap of [hkVar, twVar]) {
      for (const [canon, vars] of varMap.entries()) {
        const list = outMap.get(canon);
        if (!list) continue;
        for (const v of vars) {
          if (v === canon || Array.from(v).length !== 1) continue;
          if (!outMap.has(v)) {
            for (const e of list) pushDedup(v, e.tradOrigin ?? canon, e);
          }
        }
      }
    }
    return outMap;
  };

  const writeCharScheme = (schemeId, tradReadingsMap) => {
    const expanded = expandCharTableWithOpenCc(tradReadingsMap);
    const lines = ['char\ttrad_origin\tipa\tdesc\textra_note'];
    let entryCount = 0;
    for (const [ch, list] of expanded.entries()) {
      for (const e of list) {
        lines.push([
          ch,
          e.tradOrigin,
          e.ipa,
          sanitizeTsvField(e.desc),
          sanitizeTsvField(e.extraNote),
        ].join('\t'));
        entryCount++;
      }
    }
    filesMeta[`char-schemes/${schemeId}.tsv.gz`] = gzipWrite(path.join(CHAR_SCHEMES_DIR, `${schemeId}.tsv.gz`), lines.join('\n'));
    console.log(`[mc-qieyun-build] Wrote char-schemes/${schemeId}.tsv.gz (${tradReadingsMap.size} base -> ${expanded.size} chars, ${entryCount} readings).`);
    return expanded;
  };

  // A. PBOC (Qwert-ly/xtext docs/base.json.gz, CC BY 4.0)
  const pbocRaw = JSON.parse(
    zlib.gunzipSync(fs.readFileSync(path.join(UPSTREAM_DIR, 'Qwert-ly__xtext', 'base.json.gz'))).toString('utf8'),
  );
  const pbocTrad = new Map();
  for (const row of pbocRaw) {
    const ch = (row.z || '').trim();
    const rawY = (row.y || '').trim();
    if (!ch || Array.from(ch).length !== 1 || !rawY) continue;
    if (/[?\[\]+\u6D77\u838A]/u.test(rawY)) continue; // skip unannotated fragments e.g. Lap?, [海+莊]
    let clean = rawY.replace(/^C\./u, '');
    if (/[A-Z]/u.test(clean)) {
      throw new Error(`Unexpected uppercase cover letter in PBOC: ${ch} -> ${rawY}`);
    }
    clean = clean.replaceAll('g', 'ɡ').replaceAll('ẘ', 'w̥');
    clean = finalizeCharSchemeStoppingCoda(clean).normalize('NFC');
    const modified = clean !== rawY.replaceAll('g', 'ɡ');
    const note = modified ? `原生：${rawY}` : '';
    const desc = row.a ? `上古 · PBOC（諧聲域 ${row.a}）` : '上古 · PBOC';
    if (!pbocTrad.has(ch)) pbocTrad.set(ch, []);
    pbocTrad.get(ch).push({ ipa: clean, desc, extraNote: note });
  }

  // Clean-room PBOC polyphone primary-reading reordering & unique high-confidence Qieyun reference labels
  // Derived strictly from CC0 Guangyun `positions` + classical-frequency-sorted `tradCharRows` (zero external tables).
  const PBOC_MC_INITIAL_GROUPS = [
    [/^(?:p(?!ʰ)|pr)/u, new Set(['幫'])],
    [/^pʰ/u, new Set(['滂'])],
    [/^b/u, new Set(['並'])],
    [/^(?:m(?!̥|l)|mr)/u, new Set(['明'])],
    [/^(?:m̥|w̥)/u, new Set(['曉', '滂'])],
    [/^w(?!̥)/u, new Set(['云', '匣', '以'])],
    [/^(?:t(?!ʰ|s|r)|tr)/u, new Set(['端', '知', '章'])],
    [/^(?:tʰ(?!s)|tʰr)/u, new Set(['透', '徹', '昌'])],
    [/^(?:d(?!z)|dr)/u, new Set(['定', '澄', '常'])],
    [/^(?:st|l̥)/u, new Set(['書', '心', '審'])],
    [/^(?:n(?!̥)|nr)/u, new Set(['泥', '孃', '日'])],
    [/^n̥/u, new Set(['透', '徹', '書', '曉', '心'])],
    [/^ts(?!ʰ)/u, new Set(['精', '莊'])],
    [/^tsʰ/u, new Set(['清', '初'])],
    [/^dz/u, new Set(['從', '崇'])],
    [/^sr/u, new Set(['生', '初', '山'])],
    [/^s(?!t|l|m|r)/u, new Set(['心', '生', '邪'])],
    [/^r/u, new Set(['來'])],
    [/^l(?!̥)/u, new Set(['以', '邪', '定', '常'])],
    [/^(?:j(?!̊)|j̊)/u, new Set(['以', '書', '船'])],
    [/^(?:ml|sl|sm)/u, new Set(['船', '邪', '心', '來'])],
    [/^k(?!ʰ)/u, new Set(['見'])],
    [/^kʰ/u, new Set(['溪'])],
    [/^ɡ/u, new Set(['羣', '匣', '云'])],
    [/^ŋ/u, new Set(['疑', '曉'])],
    [/^(?:q(?!ʰ)|ʔ)/u, new Set(['影', '曉'])],
    [/^(?:qʰ|χ|h)/u, new Set(['曉', '溪'])],
    [/^ɢ/u, new Set(['匣', '云', '以'])],
  ];
  const PBOC_LABIAL_CODAS_MC = new Set(['侵', '覃', '談', '鹽', '添', '咸', '銜', '嚴', '凡', '緝', '合', '盍', '葉', '怗', '洽', '狎', '業', '乏']);
  const PBOC_CORONAL_CODAS_MC = new Set(['真', '諄', '臻', '文', '欣', '殷', '元', '寒', '桓', '刪', '山', '仙', '先', '質', '術', '櫛', '物', '迄', '月', '曷', '末', '黠', '鎋', '薛', '屑']);
  const PBOC_VELAR_CODAS_MC = new Set(['東', '冬', '鍾', '江', '陽', '唐', '庚', '耕', '清', '青', '蒸', '登', '屋', '沃', '燭', '覺', '藥', '鐸', '陌', '麥', '昔', '錫', '職', '德']);
  const PBOC_S_CODA_OPEN_MC = new Set(['祭', '泰', '夬', '廢', '怪', '隊', '代', '至', '志', '未', '霽', '震', '獮', '線', '翰', '換', '諫', '襉', '霰']);

  const scorePbocAgainstMcPos = (ipa, pos) => {
    if (!ipa || !pos) return -999;
    let score = 0;

    // 1. Tone / post-coda correspondence
    const pbocTone = ipa.endsWith('ʔ')
      ? '上'
      : (ipa.endsWith('h') || ipa.endsWith('s'))
        ? '去'
        : /[ptk]̚$/u.test(ipa)
          ? '入'
          : '平';
    if (pbocTone === pos.聲) score += 40;
    else score -= 35;

    // 2. Non-Div-III pharyngealization `ˤ` vs Division
    const hasRtr = ipa.includes('ˤ');
    if (pos.等 === '三') {
      score += hasRtr ? -25 : 25;
    } else if (pos.等 === '一' || pos.等 === '二' || pos.等 === '四') {
      score += hasRtr ? 25 : -25;
    }

    // 3. Medial `-r-` vs Div II / Zhuang group / Chongniu B
    const bareBody = ipa.replace(/ˤ/gu, '').replace(/[ʔhs]$/u, '').replace(/̚$/u, '');
    const onsetChunk = bareBody.match(/^[ptkbdɡqɢʔmnslzjwcχhŋtsrʰ̥̊ʷ]+?(?=[aeiouə])/u)?.[0] ?? '';
    const hasMedialR = onsetChunk.includes('r') && !onsetChunk.startsWith('r');
    const isDiv2OrZhuangOrB = pos.等 === '二' || '莊初崇生俟'.includes(pos.母) || pos.類 === 'B';
    if (isDiv2OrZhuangOrB) {
      score += hasMedialR ? 22 : -18;
    } else if ('端透定泥精清從心邪章昌船書常日以'.includes(pos.母) && pos.等 !== '二') {
      score += !hasMedialR ? 14 : -14;
    } else if (pos.等 === '三' && pos.類 === 'A') {
      score += !hasMedialR ? 10 : -10;
    }

    // 4. Initial group correspondence
    const initStr = bareBody.replace(/r(?=[aeiouə])/u, '');
    let initMatched = false;
    for (const [re, allowedMothers] of PBOC_MC_INITIAL_GROUPS) {
      if (re.test(initStr)) {
        if (allowedMothers.has(pos.母)) {
          score += 24;
          initMatched = true;
        }
        break;
      }
    }
    if (!initMatched) score -= 18;
    if (/^[kɡŋqɢʔhχ]w/u.test(bareBody) && pos.呼 === '合') score += 8;

    // 5. Coda place correspondence
    const stripped = ipa.replace(/[ʔh]$/u, '');
    if (/[mp]̚?$/u.test(stripped)) {
      score += PBOC_LABIAL_CODAS_MC.has(pos.韻) ? 16 : -14;
    } else if (/[nrt]̚?$/u.test(stripped)) {
      score += PBOC_CORONAL_CODAS_MC.has(pos.韻) ? 14 : -10;
    } else if (/[ŋk]̚?$/u.test(stripped)) {
      score += PBOC_VELAR_CODAS_MC.has(pos.韻) ? 16 : -14;
    } else if (ipa.endsWith('s')) {
      score += (PBOC_CORONAL_CODAS_MC.has(pos.韻) || PBOC_S_CODA_OPEN_MC.has(pos.韻) || pos.聲 === '去') ? 10 : -8;
    } else {
      const isClosedMc = PBOC_LABIAL_CODAS_MC.has(pos.韻) || PBOC_CORONAL_CODAS_MC.has(pos.韻) || PBOC_VELAR_CODAS_MC.has(pos.韻);
      score += isClosedMc ? -14 : 10;
    }
    return score;
  };

  // Curated high-frequency Pre-Qin polyphone primary anchors (applied only when exact IPA is present in PBOC)
  const PBOC_CLASSICAL_PRIMARY_ANCHORS = {
    父: 'baʔ', 行: 'ɡˤraŋ', 說: 'l̥ot̚', 食: 'mlək̚', 樂: 'rˤawk̚', 從: 'dzoŋ',
    難: 'nˤar', 惡: 'ʔˤak̚', 易: 'lek̚', 長: 'draŋ', 重: 'droŋʔ', 數: 'sroh',
    好: 'n̥ˤuʔ', 朝: 'traw', 傳: 'dron', 解: 'kˤreʔ', 觀: 'kˤon', 間: 'kˤren',
    將: 'tsaŋ', 率: 'srut̚', 見: 'kˤenh', 藏: 'dzˤaŋ', 降: 'kˤruŋh', 過: 'kwˤajh',
    與: 'jaʔ', 當: 'tˤaŋ', 相: 'saŋ', 處: 'tʰah', 復: 'buk̚', 度: 'dˤak̚',
    著: 'trak̚', 參: 'tsʰˤum', 差: 'tsʰraj', 屬: 'dok̚', 假: 'kˤraʔ', 塞: 'sˤək̚',
    省: 'sreŋʔ', 鮮: 'san', 施: 'l̥aj',
  };

  let pbocReorderedCount = 0;
  let pbocMcTaggedCount = 0;
  for (const [ch, list] of pbocTrad.entries()) {
    const mcInfo = tradCharRows.get(ch);
    const pids = mcInfo?.posIds ?? [];
    if (list.length > 1) {
      const anchorIpa = PBOC_CLASSICAL_PRIMARY_ANCHORS[ch];
      const anchorIdx = anchorIpa ? list.findIndex((item) => item.ipa === anchorIpa) : -1;
      if (anchorIdx > 0) {
        const [picked] = list.splice(anchorIdx, 1);
        list.unshift(picked);
        pbocReorderedCount++;
      } else if (anchorIdx !== 0 && pids.length > 0) {
        const primaryPos = positions.get(pids[0])?.pos;
        if (primaryPos) {
          const scored = list.map((item, idx) => ({
            item,
            idx,
            score: scorePbocAgainstMcPos(item.ipa, primaryPos),
          }));
          const best = scored.reduce((a, b) => (b.score > a.score ? b : a), scored[0]);
          const firstScore = scored[0].score;
          if (best.idx > 0 && best.score >= 40 && best.score - firstScore >= 15) {
            list.splice(best.idx, 1);
            list.unshift(best.item);
            pbocReorderedCount++;
          }
        }
      }
    }

    // Attach unique high-confidence reference Qieyun label (never force-label ambiguous N-to-1 mappings)
    if (pids.length > 0) {
      const posScoresByReading = list.map((item) => {
        const ranked = pids
          .map((pid) => ({ pid, desc: positions.get(pid)?.desc ?? '', score: scorePbocAgainstMcPos(item.ipa, positions.get(pid)?.pos) }))
          .sort((a, b) => b.score - a.score);
        return ranked;
      });
      const pidWinnerCounts = new Map();
      for (const ranked of posScoresByReading) {
        for (const r of ranked) {
          if (r.score >= 50) {
            pidWinnerCounts.set(r.pid, (pidWinnerCounts.get(r.pid) ?? 0) + 1);
          }
        }
      }
      for (let i = 0; i < list.length; i++) {
        const ranked = posScoresByReading[i];
        const top = ranked[0];
        const second = ranked[1];
        if (
          top
          && top.desc
          && top.score >= 60
          && (!second || top.score - second.score >= 25)
          && (pidWinnerCounts.get(top.pid) ?? 0) === 1
        ) {
          list[i].desc = `${list[i].desc} · 参考切韵：${top.desc}`;
          pbocMcTaggedCount++;
        }
      }
    }
  }
  console.log(`[mc-qieyun-build] PBOC clean-room reorder: ${pbocReorderedCount} polyphones promoted; ${pbocMcTaggedCount} unique Qieyun reference labels added.`);
  const pbocExpanded = writeCharScheme('pboc', pbocTrad);

  // B. Schuessler OCM & LHan (yinyunxue/schuesslerhanchinese/cldf/forms.csv, CC BY 4.0)
  const schLines = fs.readFileSync(path.join(UPSTREAM_DIR, 'yinyunxue__schuesslerhanchinese', 'forms.csv'), 'utf8')
    .split(/\r?\n/);
  const schHdr = parseCsvLine(schLines[0]);
  const colIdx = (name) => schHdr.indexOf(name);
  const iLang = colIdx('Language_ID');
  const iForm = colIdx('Form');
  const iChars = colIdx('Chinese_Characters');

  const convertOcmOnsetCluster = (rawOnset) => {
    let s = rawOnset;
    s = s
      .replaceAll('tśh', 'tɕʰ')
      .replaceAll('tś', 'tɕ')
      .replaceAll('tṣh', 'tʂʰ')
      .replaceAll('tṣ', 'tʂ')
      .replaceAll('dź', 'dʑ')
      .replaceAll('dẓ', 'dʐ')
      .replaceAll('ś', 'ɕ')
      .replaceAll('ṣ', 'ʂ')
      .replaceAll('ź', 'ʑ')
      .replaceAll('ẓ', 'ʐ')
      .replaceAll('ń', 'ȵ')
      .replaceAll('tsh', 'tsʰ')
      .replaceAll('ph', 'pʰ')
      .replaceAll('th', 'tʰ')
      .replaceAll('kh', 'kʰ')
      .replaceAll('hʰ', 'ʰ');
    // Voiceless sonorants ONLY in onset position (never in rime/coda)
    s = s
      .replace(/(?:mh|hm)/gu, 'm̥')
      .replace(/(?:nh|hn)/gu, 'n̥')
      .replace(/(?:ŋh|hŋ)/gu, 'ŋ̊')
      .replace(/(?:lh|hl)/gu, 'l̥')
      .replace(/(?:rh|hr)/gu, 'r̥')
      .replace(/(?:wh|hw)/gu, 'w̥');
    return s;
  };

  const normalizeSchuesslerOcm = (rawForm) => {
    const headRaw = rawForm.split('_')[0].trim();
    if (!headRaw || headRaw.startsWith('-')) return null; // skip rhyme-only fragments without onset
    let s = headRaw.replace(/[?!.…]/gu, '');
    // Strip unspecified pre-initial cover prefixes `C→` / `M→` / etc.
    s = s.replace(/^[CMPTN]→/u, '');
    // Map Type-B/A trailing markers and uppercase vowel typo 'I' -> 'i'
    const hasCircumflex = /\u0302/u.test(s.normalize('NFD'));
    if (s.endsWith('ᴮ')) s = s.slice(0, -1) + 'ʔ';
    s = s.replace(/[ᴬᴮ]/gu, '').replaceAll('I', 'i');
    // Strip circumflex (Type A syllable marker) & macron while keeping nasalization/underdot if any
    s = s.normalize('NFD').replace(/[\u0302\u0304]/gu, '').normalize('NFC');
    // Handle hyphenated disyllabic or prefix-stem forms
    if (s.includes('-') && !s.includes('→')) {
      const dashParts = s.split('-');
      if (/^[^aeiəou]+$/u.test(dashParts[0])) {
        // Consonant prefix hyphen (e.g. `k-hlaŋ`, `s-ləʔ`, `d-luh`): treat prefix as `→`
        s = dashParts[0] + '→' + dashParts.slice(1).join('');
      } else {
        // Compound or cognate pair (e.g. `tân-kân`, `wûi-wit`): keep first word syllable
        s = dashParts[0];
      }
    }
    // Preserve stem onset cluster boundary when prefix `p→stem` exists (so `k→hla` -> `k` + `l̥a`, NOT `kʰla`)
    let prefixPart = '';
    let stemPart = s;
    if (s.includes('→')) {
      const arrowIdx = s.lastIndexOf('→');
      prefixPart = s.slice(0, arrowIdx).replaceAll('→', '');
      stemPart = s.slice(arrowIdx + 1);
    }
    const vMatch = /[aeiəou]/u.exec(stemPart);
    if (!vMatch) return null;
    const onset = convertOcmOnsetCluster(stemPart.slice(0, vMatch.index));
    // IMPORTANT: Keep post-vocalic `-h` strictly as independent `h` (NEVER coalesce `ŋh -> ŋ̊`)
    const rime = stemPart.slice(vMatch.index);
    const pfxClean = convertOcmOnsetCluster(prefixPart);
    let ipa = (pfxClean + onset + rime).replaceAll('g', 'ɡ');
    if (/[A-Z]/u.test(ipa)) {
      throw new Error(`Unexpected uppercase in Schuessler OCM: ${rawForm} -> ${ipa}`);
    }
    ipa = finalizeCharSchemeStoppingCoda(ipa).normalize('NFC');
    const rawClean = rawForm.replaceAll('→', '-').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const extraNote = `原生：*${rawClean}${hasCircumflex ? ' (A類)' : ''}`;
    return { ipa, desc: '上古 · 許思萊 OCM（核心詞源字表）', extraNote };
  };

  const normalizeSchuesslerLhan = (rawForm) => {
    const headRaw = rawForm.split('_')[0].trim();
    if (!headRaw || headRaw.startsWith('-')) return null;
    let s = headRaw.replace(/[?!.…]/gu, '');
    if (s.includes('-')) s = s.split('-')[0];
    const hasB = s.includes('ᴮ');
    const hasC = s.includes('ᶜ');
    s = s.replace(/[ᴬᴮᶜ]/gu, '');
    const tone = hasB ? '˧˥' : hasC ? '˥˩' : '˧';
    const vMatch = /[aɑeəɛiɨoɔuy]/u.exec(s);
    if (!vMatch) return null;
    const onset = s
      .slice(0, vMatch.index)
      .replaceAll('ḍ', 'ɖ')
      .replaceAll('ṭ', 'ʈ')
      .replaceAll('ṇ', 'ɳ')
      .replaceAll('ṣ', 'ʂ')
      .replaceAll('ẓ', 'ʐ')
      .replaceAll('tśh', 'tɕʰ')
      .replaceAll('tś', 'tɕ')
      .replaceAll('dź', 'dʑ')
      .replaceAll('ś', 'ɕ')
      .replaceAll('ź', 'ʑ')
      .replaceAll('ń', 'ȵ')
      .replaceAll('tṣh', 'tʂʰ')
      .replaceAll('tṣ', 'tʂ')
      .replaceAll('dẓ', 'dʐ')
      .replaceAll('tsh', 'tsʰ')
      .replaceAll('ph', 'pʰ')
      .replaceAll('th', 'tʰ')
      .replaceAll('kh', 'kʰ')
      .replaceAll('hʰ', 'ʰ');
    const rime = s.slice(vMatch.index);
    let ipa = (onset + rime).replaceAll('g', 'ɡ');
    if (/[A-Z]/u.test(ipa)) {
      throw new Error(`Unexpected uppercase in Schuessler LHan: ${rawForm} -> ${ipa}`);
    }
    ipa = (finalizeCharSchemeStoppingCoda(ipa) + tone).normalize('NFC');
    const rawClean = rawForm.replaceAll('→', '-').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    return { ipa, desc: '東漢 · 許思萊 LHan（核心詞源字表）', extraNote: `原生：${rawClean}` };
  };

  const ocmTrad = new Map();
  const lhanTrad = new Map();
  for (let i = 1; i < schLines.length; i++) {
    const line = schLines[i];
    if (!line) continue;
    const cols = parseCsvLine(line);
    const lang = cols[iLang];
    if (lang !== 'OldChinese' && lang !== 'LateHanChinese') continue;
    const ch = (cols[iChars] || '').trim();
    const form = (cols[iForm] || '').trim();
    if (!ch || Array.from(ch).length !== 1 || !form) continue;
    if (lang === 'OldChinese') {
      const parsed = normalizeSchuesslerOcm(form);
      if (!parsed) continue;
      if (!ocmTrad.has(ch)) ocmTrad.set(ch, []);
      ocmTrad.get(ch).push(parsed);
    } else {
      const parsed = normalizeSchuesslerLhan(form);
      if (!parsed) continue;
      if (!lhanTrad.has(ch)) lhanTrad.set(ch, []);
      lhanTrad.get(ch).push(parsed);
    }
  }
  const ocmExpanded = writeCharScheme('schuessler-oc', ocmTrad);
  const lhanExpanded = writeCharScheme('schuessler-lhan', lhanTrad);

  // -------------------------------------------------------------------------
  // 6c. Sagart et al. (2019) Old Chinese core cognates (lexibank/sagartst, CC BY 4.0)
  // -------------------------------------------------------------------------
  function convertBaxterSagartOcToIpa(rawOc) {
    let primary = String(rawOc ?? '').trim();
    if (!primary || primary === '-' || primary === '?') return null;
    // Strip parenthesized alternatives `(or ...)`, split on `~`, `;`, or ` or `
    primary = primary.replace(/\(\s*or\b[^)]*\)/giu, '').split(/~|;|\bor\b/iu)[0].trim();
    primary = primary.replace(/^[*]+/u, '').trim();
    if (!primary) return null;
    // Resolve bracketed alternates like `[t,k]` or `[b/p]` -> first candidate, strip `(r)` optional medial like sagartst Form
    primary = primary
      .replace(/\[([^\]\/,]+)[\/,][^\]]*\]/gu, '$1')
      .replace(/\[([^\]]*)\]/gu, '$1')
      .replace(/\([^)]*\)/gu, '')
      .replace(/<([^>]*)>/gu, '$1')
      .replace(/[?!]/gu, '')
      .replaceAll('→', '-')
      .replaceAll('←', '');

    // Strip unspecified C- / Cə- pre-initials
    primary = primary
      .replace(/^(?:Cə[-.+]?)+/u, '')
      .replace(/^(?:C[-.+]?)+/u, '');

    // Homorganic nasal prefix `N-` or `ɴ-` / `Nə-` -> assimilate to following root consonant place
    const assimilateN = (following) => {
      const rest = following.replace(/^[.+\-]+/u, '');
      const ch = Array.from(rest)[0] ?? '';
      if ('pbmʋwPBM'.includes(ch)) return 'm' + rest;
      if ('kɡgŋxK'.includes(ch)) return 'ŋ' + rest;
      if ('qɢGχʁʔh'.includes(ch)) return 'ɴ' + rest;
      return 'n' + rest;
    };
    const mNe = /^(?:[Nɴ]ə)[.+\-]+(.*)$/u.exec(primary);
    if (mNe) {
      primary = assimilateN(mNe[1]);
      // Preserve intervening schwa before assimilated cluster if vowel-less consonant starts root
      const mFirst = Array.from(primary)[0] ?? '';
      primary = mFirst + 'ə' + primary.slice(mFirst.length);
    } else {
      const mN = /^[Nɴ](?:[.+\-]+|(?=[ptkqcɡbdɢszlmnŋr]))(.*)$/u.exec(primary);
      if (mN) primary = assimilateN(mN[1]);
    }

    // Remove morphological boundaries `.` `-` `+` (MUST NOT emit `.` into dictionary IPA!)
    let s = primary.replace(/[.+\-\s/]+/gu, '');
    if (!s) return null;

    // Order is critical: uppercase G -> ɢ BEFORE lowercase g -> ɡ!
    s = s
      .replaceAll('G', 'ɢ')
      .replaceAll('A', 'a')
      .replaceAll('ᴀ', 'a')
      .replaceAll('g', 'ɡ')
      .replaceAll('ә', 'ə');

    // Expand ASCII aspiration & onset voiceless sonorants ONLY in pre-nuclear onset
    const vIdx = s.search(/[aeəiou]/u);
    if (vIdx < 0) return null;
    let onset = s.slice(0, vIdx);
    const rime = s.slice(vIdx);
    onset = onset
      .replace(/qwh/gu, 'qʷʰ')
      .replace(/tsh/gu, 'tsʰ')
      .replace(/qh/gu, 'qʰ')
      .replace(/ph/gu, 'pʰ')
      .replace(/th/gu, 'tʰ')
      .replace(/kh/gu, 'kʰ')
      .replace(/hm/gu, 'm̥')
      .replace(/hn/gu, 'n̥')
      .replace(/hŋ/gu, 'ŋ̥')
      .replace(/hl/gu, 'l̥')
      .replace(/hr/gu, 'r̥')
      .replace(/hw/gu, 'w̥')
      .replace(/(\p{L})[̥̊]/gu, '$1̥');

    let ipa = (onset + rime).replace(/[A-Z]/gu, '');
    if (!ipa || /[?\[\]~*/]/u.test(ipa)) return null;
    // Only final bare voiceless stops get unreleased ̚ (never -ps/-ts/-ks or -ʔ!)
    ipa = finalizeCharSchemeStoppingCoda(ipa).normalize('NFC');
    return ipa;
  }

  const sgLines = fs.readFileSync(path.join(UPSTREAM_DIR, 'lexibank__sagartst', 'sino-tibetan-raw.tsv'), 'utf8')
    .split(/\r?\n/);
  const sgHdr = sgLines[0].split('\t');
  const iSgDoc = sgHdr.indexOf('DOCULECT');
  const iSgHanzi = sgHdr.indexOf('HANZI');
  const iSgConcept = sgHdr.indexOf('CONCEPT');
  const iSgChinese = sgHdr.indexOf('CHINESE');
  const iSgEntry = sgHdr.indexOf('ENTRY_IN_SOURCE');
  const iSgIpa = sgHdr.indexOf('IPA');
  const sagartTrad = new Map();

  for (let i = 1; i < sgLines.length; i++) {
    const line = sgLines[i];
    if (!line) continue;
    const cols = line.split('\t');
    if (cols[iSgDoc] !== 'Old_Chinese') continue;
    const rawHan = (cols[iSgHanzi] || '').trim();
    const rawSrc = (cols[iSgEntry] || cols[iSgIpa] || '').trim();
    if (!rawHan || !rawSrc) continue;
    const chLabel = (cols[iSgChinese] || cols[iSgConcept] || '').trim();
    const hanParts = rawHan.includes('=')
      ? rawHan.split('=').map((x) => x.trim()).filter(Boolean)
      : [rawHan];
    for (const part of hanParts) {
      const hanChars = Array.from(part);
      if (hanChars.length === 1) {
        const ipa = convertBaxterSagartOcToIpa(rawSrc);
        if (!ipa) continue;
        if (!sagartTrad.has(part)) sagartTrad.set(part, []);
        sagartTrad.get(part).push({
          ipa,
          desc: `上古 · 沙加爾核心詞 (${chLabel || '核心詞'})`,
          extraNote: `原生：${rawSrc}（Sagart et al. 2019 PNAS）`,
        });
      } else if (hanChars.length === 2 && rawSrc.includes('+')) {
        const sylRawParts = rawSrc.replace(/^[*]+/u, '').split('+').map((x) => x.trim());
        if (sylRawParts.length === 2) {
          hanChars.forEach((ch, idx) => {
            const ipa = convertBaxterSagartOcToIpa('*' + sylRawParts[idx]);
            if (!ipa) return;
            if (!sagartTrad.has(ch)) sagartTrad.set(ch, []);
            sagartTrad.get(ch).push({
              ipa,
              desc: `上古 · 沙加爾核心詞 (${chLabel || part})`,
              extraNote: `原生：${rawSrc}（${part}）`,
            });
          });
        }
      }
    }
  }
  const sagartExpanded = writeCharScheme('sagart2019-oc', sagartTrad);

  // -------------------------------------------------------------------------
  // 6d. Clean-room Rule-Derived Old Chinese (Wang Li 1985 & Li Fang-Kuei 1971)
  //     Inputs ONLY: CC0 Guangyun (`廣韻.csv`) + Apache-2.0 Shuowen (`shuowen_all.json`, Duan Yucai 17 groups & Xu Shen xiesheng)
  //     STRICTLY ZERO reference to PBOC / Schuessler / any copyrighted modern wordlists.
  // -------------------------------------------------------------------------
  const shuowenAll = JSON.parse(
    fs.readFileSync(path.join(UPSTREAM_DIR, 'shuowenjiezi__shuowen', 'shuowen_all.json'), 'utf8'),
  );
  const ZH_NUM = {
    一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
    十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17,
  };
  const swCharDuan = new Map();
  const swShengfu = new Map();
  const swReverseChildren = new Map();

  for (const entry of shuowenAll) {
    const head = (entry.wordhead || '').trim();
    if (!head || Array.from(head).length !== 1) continue;
    const duanNotesText = (entry.duan_notes || [])
      .map((d) => `${d.explanation || ''} ${d.note || ''}`)
      .join('\n');
    const dmExplicit = /(?:切|反)[。\s]+(?:古音[^。]*?)?在?第?([一二三四五六七八九十]{1,3})(?:[、與及][一二三四五六七八九十]{1,3})?部/u.exec(duanNotesText)
      ?? /(?:古音(?:讀如[^。]+[。\s]+)?(?:在)?|其音古在|合音(?:在)?|本音(?:在)?)第?([一二三四五六七八九十]{1,3})部/u.exec(duanNotesText);
    const duanNum = dmExplicit ? ZH_NUM[dmExplicit[1]] : undefined;
    if (duanNum && !swCharDuan.has(head)) {
      swCharDuan.set(head, duanNum);
    }

    const expAll = `${entry.explanation || ''} ${(entry.duan_notes?.[1]?.explanation || '')} ${(entry.duan_notes?.[0]?.explanation || '')}`;
    const sm = /(?:从|從)[^。，、]*?(\p{Script=Han})(?:亦)?(?:省)?聲/u.exec(expAll)
      ?? /(\p{Script=Han})(?:亦)?(?:省)?聲/u.exec(expAll);
    if (sm && sm[1] && sm[1] !== head) {
      swShengfu.set(head, sm[1]);
      if (!swReverseChildren.has(sm[1])) swReverseChildren.set(sm[1], new Set());
      swReverseChildren.get(sm[1]).add(head);
    }

    const targets = [
      ...(Array.isArray(entry.indexes) ? entry.indexes : []),
      ...(Array.isArray(entry.variants) ? entry.variants.map((v) => v.wordhead) : []),
    ];
    for (const alt of targets) {
      const a = (alt || '').trim();
      if (!a || Array.from(a).length !== 1 || a === head) continue;
      if (duanNum && !swCharDuan.has(a)) swCharDuan.set(a, duanNum);
      if (!swShengfu.has(a)) swShengfu.set(a, head);
    }
  }

  // Also link canonical ORTHOGRAPHIC_ALIASES into Shuowen maps
  for (const [alias, canon] of Object.entries(ORTHOGRAPHIC_ALIASES)) {
    if (!swCharDuan.has(alias) && swCharDuan.has(canon)) swCharDuan.set(alias, swCharDuan.get(canon));
    if (!swShengfu.has(alias) && swShengfu.has(canon)) swShengfu.set(alias, swShengfu.get(canon));
  }

  function resolveShengfuRoot(ch) {
    let cur = ch;
    const seen = new Set([cur]);
    for (let depth = 0; depth < 6; depth++) {
      const parent = swShengfu.get(cur);
      if (!parent || seen.has(parent)) break;
      seen.add(parent);
      cur = parent;
    }
    return cur;
  }

  // Build xiesheng root -> resonant initial class (`明/泥/疑/來`) for Li Fang-Kuei's voiceless sonorants
  const gyInitialsByChar = new Map();
  for (const [ch, pidSet] of charPosList.entries()) {
    const inits = new Set();
    for (const pid of pidSet) {
      const p = positions.get(pid)?.pos;
      if (p) inits.add(p.母);
    }
    gyInitialsByChar.set(ch, inits);
  }
  const rootResonantKind = new Map(); // root -> 'm' | 'n' | 'ŋ' | 'l'
  for (const ch of new Set([...swShengfu.keys(), ...charPosList.keys()])) {
    const root = resolveShengfuRoot(ch);
    const inits = gyInitialsByChar.get(ch);
    if (!inits) continue;
    let kind = null;
    if (inits.has('明') || inits.has('微')) kind = 'm';
    else if (inits.has('疑')) kind = 'ŋ';
    else if (inits.has('泥') || inits.has('孃') || inits.has('娘') || inits.has('日')) kind = 'n';
    else if (inits.has('來')) kind = 'l';
    if (kind && !rootResonantKind.has(root)) {
      rootResonantKind.set(root, kind);
    }
  }

  // Propagate Duan 1..17 via transitive Shuowen xiesheng root
  const charDuanStep2 = new Map(swCharDuan);
  for (const ch of charPosList.keys()) {
    if (charDuanStep2.has(ch)) continue;
    let cur = ch;
    const seen = new Set([cur]);
    for (let depth = 0; depth < 6; depth++) {
      const parent = swShengfu.get(cur);
      if (!parent || seen.has(parent)) break;
      seen.add(parent);
      if (swCharDuan.has(parent)) {
        charDuanStep2.set(ch, swCharDuan.get(parent));
        break;
      }
      cur = parent;
    }
  }

  // Unambiguous Guangyun final -> Duan group fallback
  const UNAMBIGUOUS_GY_TO_DUAN = new Map([
    ['唐', 10], ['陽', 10],
    ['蒸', 6], ['登', 6],
    ['侵', 7], ['緝', 7],
    ['談', 8], ['銜', 8], ['嚴', 8], ['凡', 8], ['盍', 8], ['洽', 8], ['狎', 8], ['業', 8], ['乏', 8], ['覃', 8], ['合', 8],
    ['歌', 17], ['戈', 17],
    ['模', 5], ['魚', 5],
    ['侯', 4],
    ['之', 1],
    ['微', 15],
    ['祭', 15], ['泰', 15], ['夬', 15], ['廢', 15],
    ['青', 11], ['耕', 11], ['清', 11],
    ['魂', 13], ['痕', 13], ['文', 13], ['殷', 13],
    ['寒', 14], ['桓', 14], ['元', 14], ['刪', 14], ['山', 14],
    ['江', 9],
  ]);

  // Legal Middle-to-Old Duan whitelist for high-consensus same-posId homophone inheritance (Fix #6)
  const LEGAL_DUAN_FOR_GY_FINAL = {
    東: [9, 3, 4, 1], 冬: [9, 3], 鍾: [9, 4], 江: [9, 4, 3, 10],
    支: [16, 17], 脂: [15, 12], 之: [1], 微: [15, 13],
    魚: [5], 虞: [5, 4], 模: [5],
    齊: [15, 16], 祭: [15], 泰: [15], 佳: [16], 皆: [15, 1], 夬: [15], 灰: [15, 1], 咍: [1, 15], 廢: [15],
    真: [12, 13], 諄: [13, 12], 臻: [12, 13], 文: [13], 殷: [13], 元: [14, 15, 13], 魂: [13], 痕: [13],
    寒: [14, 15], 桓: [14, 15], 刪: [14, 15], 山: [14, 15], 先: [14, 15, 12, 13], 仙: [14, 15, 13],
    蕭: [3, 2], 宵: [2, 3], 肴: [2, 3], 豪: [2, 3],
    歌: [17], 戈: [17], 麻: [5, 17, 16],
    陽: [10], 唐: [10], 庚: [11, 10], 耕: [11], 清: [11], 青: [11],
    蒸: [6], 登: [6], 尤: [1, 3, 4], 侯: [4, 3], 幽: [3],
    侵: [7], 覃: [8], 談: [8], 鹽: [7, 8], 添: [7, 8], 咸: [8], 銜: [8], 嚴: [8], 凡: [8],
  };

  const ENTERING_WEI15_FINALS = new Set(['真', '諄', '臻', '文', '殷', '魂', '痕']);

  function getLegalDuanList(pos) {
    const base = LEGAL_DUAN_FOR_GY_FINAL[pos.韻];
    if (!base) return undefined;
    if (pos.聲 === '入' && ENTERING_WEI15_FINALS.has(pos.韻) && !base.includes(15)) {
      return [...base, 15];
    }
    return base;
  }

  function resolveDuanGroupForChar(ch, pos) {
    const allowed = getLegalDuanList(pos);
    const direct = charDuanStep2.get(ch);
    if (direct && (!allowed || allowed.includes(direct))) return direct;
    const unam = UNAMBIGUOUS_GY_TO_DUAN.get(pos.韻);
    if (unam) return unam;
    if (pos.聲 === '入' && pos.韻 === '仙') return 15;
    return null;
  }

  // Tier 4: precompute high-consensus legal Duan vote per posId
  const posCharsMap = new Map();
  for (const [ch, pidSet] of charPosList.entries()) {
    for (const pid of pidSet) {
      if (!posCharsMap.has(pid)) posCharsMap.set(pid, []);
      posCharsMap.get(pid).push(ch);
    }
  }
  const posIdDuanVote = new Map();
  for (const [posId, { pos }] of positions.entries()) {
    const memberChars = posCharsMap.get(posId) ?? [];
    const allowed = getLegalDuanList(pos);
    if (!allowed) continue;
    const counts = new Map();
    let total = 0;
    for (const c of memberChars) {
      const d = charDuanStep2.get(c);
      if (d && allowed.includes(d)) {
        counts.set(d, (counts.get(d) ?? 0) + 1);
        total++;
      }
    }
    if (total === 0) continue;
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const [topDuan, topCnt] = sorted[0];
    if (topCnt / total >= 0.75) {
      posIdDuanVote.set(posId, topDuan);
    }
  }

  // Split Duan 1..17 into Traditional 30 Rhyme Groups with ALL 4 historical fixes from Senior Phonologist
  const DONG9_ROOTS = new Set(Array.from('冬中蟲終戎隆宮躬宋宗農降彤眾豐夢馮雄熊窮充融崇佟鬆濃'));
  const WEI_WU15_ROOTS = new Set(Array.from(
    '委威鬼歸非飛尾衣哀豈幾貴畏未韋回雷累水火美眉悲枚每內對退卒出帥率類位氣既愛懷壞乖衰追推堆崔罪遂隊毀唯維律朮弗屈勿忽胃謂渭尉慰費沸微豗虺',
  ));
  const YUE15_QU_FINALS = new Set(['祭', '泰', '夬', '廢']);
  const YUE15_RU_MATCH_FINALS = new Set(['元', '寒', '桓', '山', '仙', '刪']);

  function splitDuanToTrad30Group(ch, duan, pos) {
    const isEntering = pos.聲 === '入';
    const root = resolveShengfuRoot(ch);
    const parent = swShengfu.get(ch) ?? '';
    switch (duan) {
      case 1: return isEntering ? '職' : '之';
      case 2: return isEntering ? '藥' : '宵';
      case 3:
        // 段玉裁三部混收幽覺與屋(東一入) -> 依《廣韻》東一入嚴格分出「屋」部
        if (isEntering) {
          return (pos.韻 === '東' && pos.等 === '一') ? '屋' : '覺';
        }
        return '幽';
      case 4: return isEntering ? '屋' : '侯';
      case 5: return isEntering ? '鐸' : '魚';
      case 6: return isEntering ? '職' : '蒸';
      case 7:
        // Fix #1: Duan 7 mixed 侵/緝 with 鹽/添/葉/怗 -> split strictly by Guangyun final!
        if (pos.韻 === '鹽' || pos.韻 === '添') {
          return isEntering ? '葉' : '談';
        }
        return isEntering ? '緝' : '侵';
      case 8: return isEntering ? '葉' : '談';
      case 9:
        // Fix #4: 冬 vs 東 split (never include 逢/夆 in 冬!)
        if (pos.韻 === '冬' || DONG9_ROOTS.has(ch) || DONG9_ROOTS.has(root) || DONG9_ROOTS.has(parent)) {
          return '冬';
        }
        return '東';
      case 10: return isEntering ? '鐸' : '陽';
      case 11: return isEntering ? '錫' : '耕';
      case 12: return isEntering ? '質' : '真';
      case 13: return isEntering ? '物' : '文';
      case 14: return isEntering ? '月' : '元';
      case 15: {
        // Fix #2: Duan 15 three-way split -> 月(祭/元寒桓山仙刪入), 微/物, 脂/質
        if ((!isEntering && YUE15_QU_FINALS.has(pos.韻)) || (isEntering && YUE15_RU_MATCH_FINALS.has(pos.韻))) {
          return '月';
        }
        if (
          pos.韻 === '微' || pos.韻 === '灰' || pos.韻 === '咍' ||
          (pos.韻 === '文' && isEntering) || (pos.韻 === '殷' && isEntering) ||
          (pos.韻 === '魂' && isEntering) || (pos.韻 === '痕' && isEntering) ||
          WEI_WU15_ROOTS.has(ch) || WEI_WU15_ROOTS.has(root) || WEI_WU15_ROOTS.has(parent) ||
          (swCharDuan.get(root) === 13)
        ) {
          return isEntering ? '物' : '微';
        }
        return isEntering ? '質' : '脂';
      }
      case 16: return isEntering ? '錫' : '支';
      case 17: return '歌';
      default: return null;
    }
  }

  // Wang Li (1985《漢語語音史》) clean-room rule derivation
  const WANGLI_OC_INIT = {
    幫: 'p', 滂: 'pʰ', 並: 'b', 明: 'm',
    非: 'p', 敷: 'pʰ', 奉: 'b', 微: 'm',
    端: 't', 透: 'tʰ', 定: 'd', 泥: 'n', 來: 'l',
    知: 't', 徹: 'tʰ', 澄: 'd', 孃: 'n', 娘: 'n',
    精: 'ts', 清: 'tsʰ', 從: 'dz', 心: 's', 邪: 'z',
    莊: 'tʃ', 初: 'tʃʰ', 崇: 'dʒ', 生: 'ʃ', 俟: 'ʒ',
    章: 'tɕ', 昌: 'tɕʰ', 船: 'dʑ', 書: 'ɕ', 常: 'ʑ', 禪: 'ʑ', 日: 'ȵ', 以: 'ʎ',
    見: 'k', 溪: 'kʰ', 羣: 'ɡ', 群: 'ɡ', 疑: 'ŋ', 曉: 'x', 匣: 'ɣ', 云: 'ɣ', 影: 'ʔ',
  };
  const WANGLI_OC_RIME = {
    之: 'ə', 職: 'ək̚', 蒸: 'əŋ',
    支: 'e', 錫: 'ek̚', 耕: 'eŋ',
    魚: 'a', 鐸: 'ak̚', 陽: 'aŋ',
    侯: 'o', 屋: 'ok̚', 東: 'oŋ',
    宵: 'au', 藥: 'auk̚',
    幽: 'u', 覺: 'uk̚', 冬: 'uŋ',
    脂: 'ei', 質: 'et̚', 真: 'en',
    微: 'əi', 物: 'ət̚', 文: 'ən',
    歌: 'ai', 月: 'at̚', 元: 'an',
    緝: 'əp̚', 侵: 'əm',
    葉: 'ap̚', 談: 'am',
  };
  const WANGLI_TONE_4 = { 平: '˧', 上: '˧˥', 去: '˥˩', 入: '˧' };

  function deriveWangLiOc(ch, posId, pos) {
    const init = WANGLI_OC_INIT[pos.母];
    if (!init) throw new Error(`Unmapped WangLi OC initial: ${pos.母} (${pos.描述})`);
    const duan = resolveDuanGroupForChar(ch, pos) ?? posIdDuanVote.get(posId) ?? LEGAL_DUAN_FOR_GY_FINAL[pos.韻]?.[0];
    if (!duan) return null;
    const grp = splitDuanToTrad30Group(ch, duan, pos);
    if (!grp) return null;
    let rime = WANGLI_OC_RIME[grp];
    if (!rime) return null;

    // 1985 Wang Li long entering tone (`長入`) on 祭/泰/夬/廢 (`月部` non-entering Qieyun going tone)
    const isLongEntering = grp === '月' && ['祭', '泰', '夬', '廢'].includes(pos.韻);
    let tone = WANGLI_TONE_4[pos.聲];
    if (isLongEntering) {
      rime = 'aːt̚';
      tone = '˧';
    }

    // Medial: 開一 Ø, 合一 u/w, 開二 e, 合二 we/w, 開三/四 i, 合三/四 iw/wi (avoid duplicate glides)
    const isHekou = pos.呼 === '合' || (pos.屬於('幫組') && ['模', '虞', '灰', '魂', '微', '文', '元', '物', '沒', '月', '凡', '乏'].includes(pos.韻));
    const div = pos.等;
    let medial = '';
    if (div === '一') {
      if (isHekou && !rime.startsWith('u') && !rime.startsWith('o')) medial = 'w';
    } else if (div === '二') {
      if (isHekou) medial = 'w';
      if (!rime.startsWith('e')) medial += 'e';
    } else if (div === '三' || div === '四') {
      if (isHekou) {
        medial = (rime.startsWith('u') || rime.startsWith('o')) ? 'i' : 'iw';
      } else if (!rime.startsWith('i')) {
        medial = 'i';
      }
    }
    // Avoid awkward medial `i` directly after palatal `ʎ`/`tɕ`/`ȵ`? Keep clean syllable without `ee`/`ww`
    if (init === 'ʎ' && medial.startsWith('i')) medial = medial.slice(1);
    const ipa = (init + medial + rime + tone).replaceAll('g', 'ɡ').normalize('NFC');
    const longNote = isLongEntering ? ' · 長入' : '';
    return {
      ipa,
      desc: `上古 · 王力規則推導（${grp}部${longNote}）`,
      extraNote: `依《漢語語音史》(1985) 規則推導 · 非原著逐字表（切韻：${pos.母}${pos.等}${pos.韻}${pos.聲}）`,
    };
  }

  // Li Fang-Kuei (1971《上古音研究》) clean-room rule derivation
  const LFK_VOICELESS_SONORANT_ROOTS = {
    m: 'm̥', n: 'n̥', ŋ: 'ŋ̥', l: 'l̥',
  };
  const LFK_VELAR_LABIALIZABLE = new Set(['見', '溪', '羣', '群', '疑', '曉', '匣', '云', '影']);
  const LFK_GROUP_22 = {
    之: 'əɡ', 職: 'ək̚', 蒸: 'əŋ',
    幽: 'əɡʷ', 覺: 'əkʷ̚', 冬: 'əŋʷ',
    宵: 'aɡʷ', 藥: 'akʷ̚',
    侯: 'uɡ', 屋: 'uk̚', 東: 'uŋ',
    魚: 'aɡ', 鐸: 'ak̚', 陽: 'aŋ',
    支: 'iɡ', 錫: 'ik̚', 耕: 'iŋ',
    脂: 'id', 質: 'it̚', 真: 'in',
    微: 'əd', 物: 'ət̚', 文: 'ən',
    月: 'ad', 元: 'an',
    歌: 'ar',
    緝: 'əp̚', 侵: 'əm',
    葉: 'ap̚', 談: 'am',
  };

  function deriveLiFangKueiOc(ch, posId, pos) {
    const isHekou = pos.呼 === '合';
    const root = resolveShengfuRoot(ch);
    const resKind = rootResonantKind.get(root);

    // Initial (來=l, 以=r; 知莊為 *Cr; 章組為舌音+*j)
    let init = '';
    const m = pos.母;
    if (m === '曉' && resKind) {
      init = LFK_VOICELESS_SONORANT_ROOTS[resKind];
      if (isHekou && init === 'ŋ̥') init = 'ŋ̥ʷ';
    } else if (LFK_VELAR_LABIALIZABLE.has(m)) {
      const baseV = { 見: 'k', 溪: 'kʰ', 羣: 'ɡ', 群: 'ɡ', 疑: 'ŋ', 曉: 'x', 匣: 'ɡ', 云: 'ɡ', 影: 'ʔ' }[m];
      init = isHekou ? baseV + 'ʷ' : baseV;
    } else {
      init = {
        幫: 'p', 滂: 'pʰ', 並: 'b', 明: 'm',
        非: 'p', 敷: 'pʰ', 奉: 'b', 微: 'm',
        端: 't', 透: 'tʰ', 定: 'd', 泥: 'n', 來: 'l',
        知: 'tr', 徹: 'tʰr', 澄: 'dr', 孃: 'nr', 娘: 'nr',
        精: 'ts', 清: 'tsʰ', 從: 'dz', 心: 's', 邪: 'z',
        莊: 'tsr', 初: 'tsʰr', 崇: 'dzr', 生: 'sr', 俟: 'zr',
        章: 'tj', 昌: 'tʰj', 船: 'dj', 書: 'stj', 常: 'dj', 禪: 'dj', 日: 'nj', 以: 'r',
      }[m] ?? '';
    }
    if (!init) throw new Error(`Unmapped LiFangKuei OC initial: ${m} (${pos.描述})`);
    const duan = resolveDuanGroupForChar(ch, pos) ?? posIdDuanVote.get(posId) ?? LEGAL_DUAN_FOR_GY_FINAL[pos.韻]?.[0];
    if (!duan) return null;
    const grp = splitDuanToTrad30Group(ch, duan, pos);
    if (!grp) return null;

    // Medials: Div II -> -r- (avoid rr), Div III -> -j- (avoid jj)
    let medial = '';
    if (pos.等 === '二' && !init.endsWith('r')) {
      medial = 'r';
    } else if (pos.等 === '三' && !init.endsWith('j')) {
      medial = 'j';
    }

    // 22-group core (月 group non-entering -> *-adh; entering -> *-at̚)
    let core = LFK_GROUP_22[grp];
    if (!core) return null;
    if (grp === '月' && pos.聲 === '入') {
      core = 'at̚';
    }
    // Li Fang-Kuei *iə vocalism on 四等/三等 幽/覺/冬 (`*iəɡʷ`)
    if ((grp === '幽' || grp === '覺' || grp === '冬') && (pos.等 === '三' || pos.等 === '四') && !medial.includes('j')) {
      medial = 'j';
    }
    // Medial *u for non-labial, non-labiovelarized hekou syllables (e.g. 端 *tuan, 亂 *luanh, 出 *tʰjuət̚)
    if (
      isHekou &&
      !init.includes('ʷ') &&
      !['幫', '滂', '並', '明', '非', '敷', '奉', '微'].includes(m) &&
      !core.startsWith('u') &&
      !['幽', '覺', '冬', '宵', '藥', '侯', '屋', '東'].includes(grp)
    ) {
      medial += 'u';
    }

    // Tone suffix: 上聲 -ʔ (raw -x in extraNote), 去聲 -h (月部去聲 already ends in -h if we avoid doubling), 平/入 Ø
    let toneIpa = '';
    let rawTone = '';
    if (pos.聲 === '上') {
      toneIpa = 'ʔ';
      rawTone = 'x';
    } else if (pos.聲 === '去') {
      toneIpa = 'h';
      rawTone = 'h';
    }

    const baseIpa = (init + medial + core).replaceAll('g', 'ɡ');
    const ipa = (baseIpa + toneIpa).normalize('NFC');
    const rawLfk = '*' + baseIpa.replace(/̚$/u, '') + rawTone;
    return {
      ipa,
      desc: `上古 · 李方桂規則推導（${grp === '月' && pos.聲 !== '入' ? '祭' : grp}部）`,
      extraNote: `原生：${rawLfk} · 依《上古音研究》(1971) 規則推導（非原著逐字表）`,
    };
  }

  // Zhengzhang Shangfang (2003/2013《上古音系》) clean-room rule derivation
  // Derived strictly from CC0 廣韻 + Apache-2.0 說文段注 rules (never copies published book table).
  const ZZ_OC_RIME_RULES = {
    之: ['ɯ', '', ''], 職: ['ɯ', 'k̚', 'ɡ'], 蒸: ['ɯ', 'ŋ', 'ŋ'],
    幽: ['u', '', ''], 覺: ['u', 'k̚', 'ɡ'], 冬: ['u', 'ŋ', 'ŋ'],
    侯: ['o', '', ''], 屋: ['o', 'k̚', 'ɡ'], 東: ['o', 'ŋ', 'ŋ'],
    魚: ['a', '', ''], 鐸: ['a', 'k̚', 'ɡ'], 陽: ['a', 'ŋ', 'ŋ'],
    支: ['e', '', ''], 錫: ['e', 'k̚', 'ɡ'], 耕: ['e', 'ŋ', 'ŋ'],
    脂: ['i', '', ''], 質: ['i', 't̚', 'd'], 真: ['i', 'n', 'n'],
    微: ['ɯ', 'l', 'l'], 物: ['ɯ', 't̚', 'd'], 文: ['ɯ', 'n', 'n'],
    歌: ['a', 'l', 'l'], 元: ['a', 'n', 'n'],
    緝: ['ɯ', 'p̚', 'b'], 侵: ['ɯ', 'm', 'm'],
    葉: ['a', 'p̚', 'b'], 談: ['a', 'm', 'm'],
  };
  const ZZ_LABIAL_INITIALS = new Set(['幫', '滂', '並', '明', '非', '敷', '奉', '微']);
  const ZZ_VELAR_INIT = { 見: 'k', 溪: 'kʰ', 羣: 'ɡ', 群: 'ɡ', 疑: 'ŋ', 影: 'ʔ' };
  const ZZ_LARYNGEAL_INIT = { 曉: 'h', 匣: 'ɦ', 云: 'ɦ' };

  function deriveZhengzhangOc(ch, posId, pos) {
    const isHekou = pos.呼 === '合';
    const root = resolveShengfuRoot(ch);
    const resKind = rootResonantKind.get(root);
    const m = pos.母;

    let init = '';
    if (m === '曉' && resKind) {
      init = LFK_VOICELESS_SONORANT_ROOTS[resKind];
      if (isHekou && init === 'ŋ̥') init = 'ŋ̥ʷ';
    } else if (ZZ_VELAR_INIT[m]) {
      init = isHekou ? ZZ_VELAR_INIT[m] + 'ʷ' : ZZ_VELAR_INIT[m];
    } else if (ZZ_LARYNGEAL_INIT[m]) {
      init = isHekou ? ZZ_LARYNGEAL_INIT[m] + 'ʷ' : ZZ_LARYNGEAL_INIT[m];
    } else {
      init = {
        幫: 'p', 滂: 'pʰ', 並: 'b', 明: 'm',
        非: 'p', 敷: 'pʰ', 奉: 'b', 微: 'm',
        端: 't', 透: 'tʰ', 定: 'd', 泥: 'n', 來: 'r',
        知: 'tr', 徹: 'tʰr', 澄: 'dr', 孃: 'nr', 娘: 'nr',
        精: 'ts', 清: 'tsʰ', 從: 'dz', 心: 's', 邪: 'z',
        莊: 'tsr', 初: 'tsʰr', 崇: 'dzr', 生: 'sr', 俟: 'zr',
        章: 'tj', 昌: 'tʰj', 船: 'dj', 書: 'l̥j', 常: 'dj', 禪: 'dj', 日: 'nj', 以: 'l',
      }[m] ?? '';
    }
    if (!init) throw new Error(`Unmapped Zhengzhang OC initial: ${m} (${pos.描述})`);

    const duan = resolveDuanGroupForChar(ch, pos) ?? posIdDuanVote.get(posId) ?? LEGAL_DUAN_FOR_GY_FINAL[pos.韻]?.[0];
    if (!duan) return null;
    const grp = splitDuanToTrad30Group(ch, duan, pos);
    if (!grp) return null;

    let spec = ZZ_OC_RIME_RULES[grp];
    if (!spec) {
      if (grp === '宵') {
        const v = (pos.等 === '四' || (pos.等 === '三' && pos.類 !== 'B')) ? 'e' : 'a';
        spec = [v, 'w', 'w'];
      } else if (grp === '藥') {
        const v = pos.韻 === '錫' ? 'e' : 'a';
        spec = [v, 'wk̚', 'wɡ'];
      } else if (grp === '月') {
        spec = pos.聲 === '入' ? ['a', 't̚', 'd'] : ['a', 't̚', 'd'];
      }
    }
    if (!spec) return null;
    const [vowel, codaIpa, codaRaw] = spec;

    // Signature Zhengzhang feature: long vowel `ː` on Divisions I/II/IV, short on Div III
    const len = pos.等 !== '三' ? 'ː' : '';

    let medial = '';
    if ((pos.等 === '二' || pos.類 === 'B') && !init.endsWith('r')) {
      medial += 'r';
    }
    if (
      isHekou &&
      !init.includes('ʷ') &&
      !init.endsWith('w') &&
      !ZZ_LABIAL_INITIALS.has(m) &&
      vowel !== 'u' &&
      vowel !== 'o'
    ) {
      medial += 'w';
    }

    const toneSuffix = pos.聲 === '上' ? 'ʔ' : (pos.聲 === '去' ? 's' : '');
    const ipa = (init + medial + vowel + len + codaIpa + toneSuffix).replaceAll('g', 'ɡ').normalize('NFC');
    const rawZz = ('*' + init + medial + vowel + len + codaRaw + toneSuffix).replaceAll('g', 'ɡ').normalize('NFC');
    return {
      ipa,
      desc: `上古 · 鄭張尚芳規則推導（${grp === '月' && pos.聲 !== '入' ? '祭' : grp}部）`,
      extraNote: `原生：${rawZz} · 依《上古音系》(2003/2013) 規則潔淨推導（非原著逐字表）`,
    };
  }

  const wangliOcTrad = new Map();
  const lfkOcTrad = new Map();
  const zzOcTrad = new Map();
  for (const [ch, { tradOrigin, posIds }] of tradCharRows.entries()) {
    for (const pid of posIds) {
      const entry = positions.get(pid);
      if (!entry) continue;
      const wlRes = deriveWangLiOc(ch, pid, entry.pos);
      if (wlRes) {
        if (!wangliOcTrad.has(ch)) wangliOcTrad.set(ch, []);
        wangliOcTrad.get(ch).push(wlRes);
      }
      const lfkRes = deriveLiFangKueiOc(ch, pid, entry.pos);
      if (lfkRes) {
        if (!lfkOcTrad.has(ch)) lfkOcTrad.set(ch, []);
        lfkOcTrad.get(ch).push(lfkRes);
      }
      const zzRes = deriveZhengzhangOc(ch, pid, entry.pos);
      if (zzRes) {
        if (!zzOcTrad.has(ch)) zzOcTrad.set(ch, []);
        zzOcTrad.get(ch).push(zzRes);
      }
    }
  }
  const wangliOcExpanded = writeCharScheme('wangli-oc', wangliOcTrad);
  const lfkOcExpanded = writeCharScheme('lifangkuei-oc', lfkOcTrad);
  const zzOcExpanded = writeCharScheme('zhengzhang-oc', zzOcTrad);

  const rawUpstreamMeta = JSON.parse(fs.readFileSync(path.join(UPSTREAM_DIR, '_repos_meta.json'), 'utf8'));
  const usedRepos = [
    'nk2028/tshet-uinh-data',
    'nk2028/tshet-uinh-examples',
    'nk2028/obsolete-romanizations-examples',
    'nk2028/rime-tupa',
    'nk2028/opencc-data',
    'Qwert-ly/xtext',
    'yinyunxue/schuesslerhanchinese',
    'lexibank/sagartst',
    'shuowenjiezi/shuowen',
  ];
  const upstreamMeta = Object.fromEntries(
    usedRepos
      .filter((repo) => rawUpstreamMeta[repo])
      .map((repo) => [repo, {
        sha: rawUpstreamMeta[repo].sha,
        license: rawUpstreamMeta[repo].license,
        date: rawUpstreamMeta[repo].date,
        ...(rawUpstreamMeta[repo].doi ? { doi: rawUpstreamMeta[repo].doi } : {}),
        ...(repo === 'Qwert-ly/xtext' ? {
          dataVersion: '26.11.21',
          attribution: 'Nulll (PBOC / Philology-Based Old Chinese)',
          url: 'https://github.com/Qwert-ly/xtext',
          queryUrl: 'https://qwert-ly.github.io/xtext/',
          modifications: 'IPA normalization (g->ɡ, ẘ->w̥, C. stripped to extra_note, final -p/-t/-k -> -p̚/-t̚/-k̚), OpenCC simplified expansion, clean-room polyphone primary-reading reordering against CC0 Guangyun classical frequency, and unique high-confidence reference Qieyun labels.',
        } : {}),
      }]),
  );
  const ALL_SCHEMES_CHRONO = [
    'pboc', 'sagart2019-oc', 'schuessler-oc', 'wangli-oc', 'lifangkuei-oc', 'zhengzhang-oc', 'schuessler-lhan',
    'unt', 'msoeg', 'polyhedron', 'polyhedron-2014', 'zhengzhang', 'panwuyun', 'wangli', 'karlgren',
    'high-tang', 'mid-tang', 'n-song', 'mongol', 'zhongyuan', 'onp',
  ];
  const manifest = {
    version: 'mc-qieyun-v1',
    generatedAt: new Date().toISOString(),
    positionCount: positions.size,
    characterCount: allCharRows.size,
    disambiguationWordCount: wordEntries.size,
    schemes: ALL_SCHEMES_CHRONO,
    qieyunSchemes: Object.keys(schemeRows),
    charSchemes: ['pboc', 'sagart2019-oc', 'schuessler-oc', 'wangli-oc', 'lifangkuei-oc', 'zhengzhang-oc', 'schuessler-lhan'],
    upstream: upstreamMeta,
    files: filesMeta,
  };
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), manifestText, 'utf8');

  // Print 21-scheme representative character comparison table
  console.log('\n[mc-qieyun-build] 21-Scheme Chronological Sample Comparison Table:');
  const qieyunMap = {};
  for (const sId of manifest.qieyunSchemes) {
    qieyunMap[sId] = new Map(schemeRows[sId].map(([pid, ipa, note]) => [pid, { ipa, note }]));
  }
  const charSchemeMaps = {
    pboc: pbocExpanded,
    'sagart2019-oc': sagartExpanded,
    'schuessler-oc': ocmExpanded,
    'wangli-oc': wangliOcExpanded,
    'lifangkuei-oc': lfkOcExpanded,
    'zhengzhang-oc': zzOcExpanded,
    'schuessler-lhan': lhanExpanded,
  };
  const sampleText = Array.from('关雎天人山风月白日水上火行不隰有苌楚叶逢丰以来瑛');
  console.log('char\t' + manifest.schemes.join('\t'));
  for (const ch of sampleText) {
    const info = allCharRows.get(ch);
    const pid = info?.posIds[0];
    const cols = manifest.schemes.map((s) => {
      if (charSchemeMaps[s]) return charSchemeMaps[s].get(ch)?.[0]?.ipa ?? '-';
      return pid ? (qieyunMap[s].get(pid)?.ipa ?? '?') : '?';
    });
    console.log(`${ch}\t${cols.join('\t')}`);
  }

  // -------------------------------------------------------------------------
  // 7. Full Python phonetics & M33 validation across ALL unique phonemes (21 schemes)
  // -------------------------------------------------------------------------
  const pyExe = fs.existsSync('F:/TensorTract3_Train/.venv/Scripts/python.exe')
    ? 'F:/TensorTract3_Train/.venv/Scripts/python.exe'
    : 'python';
  const validateScript = path.join(CACHE_ROOT, 'validate_phonemes.py');
  fs.writeFileSync(validateScript, `
import gzip, json, pathlib, sys
import numpy as np

repo = pathlib.Path(r"${REPO_ROOT.replace(/\\/g, '\\\\')}")
sys.path.insert(0, str(repo / "engine"))
sys.path.insert(0, str(repo / "engine" / "model_bundle" / "packages" / "kf_ipa_synth"))

from kf_ipa_synth.phonetics import (
    validate_ipa_diacritics,
    ipa_to_phon_features,
    ipa_to_phon_features_32_checked,
    apply_diacritics_to_phys27,
)
import m33_onnx_runtime as m33
from m33_onnx_runtime import (
    load_canonical_m33_poses,
    lookup_canonical_m33_pose_norm,
    apply_diacritics_to_phys33,
    compute_m33_organ_mask_20,
)

# Segmenter aligned with src/data/ipa-segments.ts
import re
TONE_RE = re.compile(r"[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+$")
MODS = set("ʰʱʷꟹᵝʲˠˤʶˀˁᵚᶤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒̚͜͡")
import unicodedata
def split_phones(syl):
    s = TONE_RE.sub("", unicodedata.normalize("NFC", syl.strip()))
    chars = list(s)
    out = []
    i = 0
    while i < len(chars):
        ch = chars[i]
        tok = ch
        i += 1
        while i < len(chars):
            nxt = chars[i]
            if nxt in ("͡", "͜") and i + 1 < len(chars):
                tok += nxt + chars[i + 1]
                i += 2
                continue
            if unicodedata.category(nxt).startswith("M") or nxt in MODS:
                tok += nxt
                i += 1
                continue
            # Merge common affricate + fricative pairs (ts, dz, tɕ, dʑ, tʂ, dʐ, tʃ, dʒ, ȶɕ, ȡʑ)
            if re.sub(r"[\\u0300-\\u036fʰʱʷʲˠˤʶˀˁᵚᶤ˞ʼ̚]+$", "", tok) in ("t", "d", "ʈ", "ɖ", "ȶ", "ȡ") and nxt in ("s", "z", "ɕ", "ʑ", "ʂ", "ʐ", "ʃ", "ʒ"):
                tok += nxt
                i += 1
                continue
            break
        out.append(tok)
    return out

base_dir = repo / "public" / "vocal-tract" / "assets" / "mc-qieyun-v1"
unique_phones = set()
for subdir, ipa_col in (("schemes", 1), ("char-schemes", 2)):
    for p in sorted((base_dir / subdir).glob("*.tsv.gz")):
        scheme = p.name.split(".")[0]
        pset = set()
        with gzip.open(p, "rt", encoding="utf-8") as f:
            header = next(f)
            for line in f:
                parts = line.rstrip("\\n").split("\\t")
                ipa = parts[ipa_col]
                for ph in split_phones(ipa):
                    pset.add(ph)
                    unique_phones.add(ph)
        print(f"[py-validate] {scheme}: {len(pset)} unique phones")

bank = load_canonical_m33_poses()

errors = []
for ph in sorted(unique_phones):
    val = validate_ipa_diacritics(ph)
    if not val["valid"]:
        errors.append(("validate", ph, val["errors"]))
    f22 = ipa_to_phon_features(ph)
    if float(np.linalg.norm(f22)) < 1e-6:
        errors.append(("feat22_zero", ph, None))
    f32, ok = ipa_to_phon_features_32_checked(ph)
    if not ok or float(np.linalg.norm(f32)) < 1e-6:
        errors.append(("feat32_unknown", ph, ok))
    p27 = apply_diacritics_to_phys27(np.zeros(27, dtype=np.float32), ph)
    if not np.all(np.isfinite(p27)):
        errors.append(("phys27_nan", ph, None))
    p33 = lookup_canonical_m33_pose_norm(bank, ph)
    if p33.shape != (33,) or not np.all(np.isfinite(p33)):
        errors.append(("pose33_nan", ph, None))
    w20 = compute_m33_organ_mask_20(ph)
    if w20.shape != (20,) or not np.all(np.isfinite(w20)):
        errors.append(("organ20_nan", ph, None))

print(f"[py-validate] Checked {len(unique_phones)} total unique phones across all 21 schemes. Errors: {len(errors)}")
if errors:
    for e in errors[:40]:
        print("  ERROR:", e)
    sys.exit(1)
print("[py-validate] ALL PASSED (0 errors, 0 unknown 32D features, all 33D/27D/20D poses finite).")
`, 'utf8');

  console.log('\n[mc-qieyun-build] Running Python full-inventory validation across all 21 schemes...');
  const pyOut = execFileSync(pyExe, ['-B', validateScript], { encoding: 'utf8' });
  console.log(pyOut);
}

main();

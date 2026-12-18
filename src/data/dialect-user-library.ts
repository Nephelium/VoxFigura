import { shallowRef } from 'vue';
import { zhScriptFallbackChars } from '@vocalcut/g2p';
import { applyDialectSandhi, type DialectTonePack, type SandhiRule, type SandhiSyllableInput } from '@vocalcut/core';
import type { DialectSandhiRule, DialectTone } from './dialect-packs';
import { writtenToneLevels } from './ipa-segments';
import type { SavedEntryProsody } from './lexicon-prosody';

export interface DialectLexiconEntry {
  text: string;
  ipa: string;
  note: string;
  tone?: string;
  prosody?: SavedEntryProsody;
}
export interface SavedDialect {
  id: string;
  name: string;
  base: string;
  tones: DialectTone[];
  sandhi: DialectSandhiRule[];
  poseSetId?: string;
  pitchRangeHz?: [number, number];
  callAliases?: string[];
  updatedAt?: number;
  lexicon: DialectLexiconEntry[];
}
const libraryKey = 'vocalcut.dialect.library.v1';
function loadProfiles(): SavedDialect[] {
  try { return JSON.parse(localStorage.getItem(libraryKey) || '[]') as SavedDialect[]; }
  catch { return []; }
}
export const savedDialects = shallowRef(loadProfiles());

function writeDialects(profiles: SavedDialect[]): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(libraryKey, JSON.stringify(profiles));
  savedDialects.value = profiles;
}

/** Save a named snapshot. Editing a stock preset never modifies the named library. */
export function saveDialect(profile: Omit<SavedDialect, 'id'>, id?: string): SavedDialect {
  const name = profile.name.trim();
  if (!name) throw new Error('为方言包填写名称');
  if (savedDialects.value.some(item => item.name === name && item.id !== id)) throw new Error('已有同名方言包');
  const saved: SavedDialect = { ...JSON.parse(JSON.stringify(profile)), id: id ?? `dialect:${crypto.randomUUID()}`, name, updatedAt: Date.now() };
  writeDialects(id && savedDialects.value.some(item => item.id === id)
    ? savedDialects.value.map(item => item.id === id ? saved : item)
    : [...savedDialects.value, saved]);
  return saved;
}

export function deleteDialect(id: string): boolean {
  if (!savedDialects.value.some(pack => pack.id === id)) return false;
  writeDialects(savedDialects.value.filter(pack => pack.id !== id));
  return true;
}

function isRestorableDialect(value: unknown): value is SavedDialect {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Partial<SavedDialect>;
  return typeof v.id === 'string' && v.id.length > 0 && typeof v.name === 'string' && v.name.trim().length > 0
    && typeof v.base === 'string' && Array.isArray(v.tones) && Array.isArray(v.sandhi) && Array.isArray(v.lexicon)
    && (v.updatedAt === undefined || (typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt)));
}

/**
 * Merge saved dialect packs restored from the on-disk backup: union by id, the newer `updatedAt`
 * wins, packs only present locally are kept. Returns the number of added or replaced packs.
 */
export function mergeRestoredDialects(remote: unknown): number {
  if (!Array.isArray(remote)) return 0;
  const next = [...savedDialects.value];
  let changed = 0;
  for (const item of remote) {
    if (!isRestorableDialect(item)) continue;
    const idx = next.findIndex(pack => pack.id === item.id);
    if (idx >= 0 && (next[idx].updatedAt ?? 0) >= (item.updatedAt ?? 0)) continue;
    const baseName = item.name.trim();
    let name = baseName;
    for (let i = 2; next.some(pack => pack.id !== item.id && pack.name === name); i++) name = `${baseName} · ${i}`;
    const restored: SavedDialect = { ...JSON.parse(JSON.stringify(item)), name };
    if (idx >= 0) next[idx] = restored;
    else next.push(restored);
    changed++;
  }
  if (changed > 0) writeDialects(next);
  return changed;
}

export function toneDigits(value: string): string {
  return value.trim().replace(/[˥˦˧˨˩]/gu, ch => String(5 - '˥˦˧˨˩'.indexOf(ch)))
    .replace(/[⁰¹²³⁴⁵]/gu, ch => String('⁰¹²³⁴⁵'.indexOf(ch)));
}
const levels = (text: string) => /^([0-5]{1,3})$/u.test(toneDigits(text)) ? toneDigits(text) : '';
const wildcard = (text?: string) => !text || /^(?:[XYZ]|\*)$/iu.test(text);
const outLevel = (value = '') => levels(value) || value.match(/\[([0-5]{1,3})\]/u)?.[1];
const isLegacyCheckedCodaRow = (rule: Pick<DialectSandhiRule, 'type' | 'trig' | 'out'>) =>
  rule.type === 'word_pattern' && /^-?[ptk](?:\/-?[ptk])+$/u.test(rule.trig.trim()) && rule.out.includes('̚');

export interface SandhiRuleInspection {
  ok: boolean;
  disabled?: boolean;
  legacySkipped?: boolean;
  compiled: SandhiRule[];
  summary: string;
  error?: string;
  warning?: string;
  sampleTest?: { tones: string; word: string };
}

export const SANDHI_RULE_TEMPLATES: Readonly<Record<DialectSandhiRule['type'], Omit<DialectSandhiRule, 'en'>>> = {
  pair: {
    type: 'pair',
    trig: '53 + 55',
    out: '55 + 55',
    note: '邻接双字变调：前字按右邻声调改写（不变位置可填 X）',
  },
  lexical: {
    type: 'lexical',
    trig: '袋/盒/妹',
    out: '35',
    note: '词项特例变调：按单字字面匹配，多字用 / 分隔，可加 + 后字调',
  },
  word_pattern: {
    type: 'word_pattern',
    trig: '44 + X + Y',
    out: '44 + 33 + 21',
    note: '整词广用式变调：按首字调类与词长统一展开整词调型',
  },
};

function buildBaseCategories(tones: readonly DialectTone[]) {
  return tones.map((tone, index) => ({
    id: tone.id || `T${index + 1}`,
    label: tone.name,
    levels: levels(tone.chao) || '33',
    dur_scale: tone.checked ? 0.55 : 1,
    checked: tone.checked,
    coda_release: tone.checked ? 'unreleased' as const : 'released' as const,
  }));
}

function compileSingleSandhiRule(
  rule: DialectSandhiRule,
  categories: ReturnType<typeof buildBaseCategories>,
): SandhiRuleInspection {
  const resolveCat = (token: string): string | undefined => {
    const trimmed = token.trim();
    if (!trimmed) return undefined;
    const named = categories.find(item => item.id === trimmed || item.label === trimmed);
    if (named) return named.id;
    const raw = levels(trimmed);
    if (!raw) return undefined;
    const match = categories.find(item => item.levels === raw);
    if (match) return match.id;
    const id = 'level:' + raw;
    categories.push({ id, label: raw, levels: raw, dur_scale: 1, checked: false, coda_release: 'released' });
    return id;
  };
  const describeCat = (id: string): string => {
    if (id === '*') return '任意调';
    const found = categories.find(item => item.id === id);
    if (!found) return id;
    return found.id.startsWith('level:') ? found.levels : `${found.label}(${found.levels})`;
  };
  const sampleLevel = (id: string, fallbackIdx = 0): string => {
    if (id === '*') return categories[fallbackIdx]?.levels ?? categories[0]?.levels ?? '55';
    const found = categories.find(item => item.id === id);
    return found?.levels ?? '55';
  };

  const trig = rule.trig.trim();
  const outRaw = rule.out.trim();
  const input = trig ? trig.split('+').map(s => s.trim()) : [];
  const output = outRaw ? outRaw.split('+').map(s => s.trim()) : [];

  if (rule.type === 'pair') {
    if (input.length !== 2 || !input[0] || !input[1]) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: '邻接双字触发须写成「左调 + 右调」（如 53 + 55 或 213 + X）',
      };
    }
    const left = wildcard(input[0]) ? '*' : resolveCat(input[0]);
    const right = wildcard(input[1]) ? '*' : resolveCat(input[1]);
    if (!left) {
      return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: `左侧触发「${input[0]}」不是合法五度值、调类名称或通配符 X` };
    }
    if (!right) {
      return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: `右侧触发「${input[1]}」不是合法五度值、调类名称或通配符 X` };
    }
    if (!output.length || output.length > 2) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: '邻接双字输出须写成「左输出 + 右输出」（不变位置可填 X，如 55 + 55 或 53 + X）',
      };
    }
    for (let k = 0; k < output.length; k++) {
      if (output[k] && !wildcard(output[k]) && !outLevel(output[k])) {
        return {
          ok: false,
          disabled: !rule.en,
          compiled: [],
          summary: '',
          error: `输出第 ${k + 1} 项「${output[k]}」不是合法五度值（0–5 数字）或通配符 X`,
        };
      }
    }
    const leftOut = wildcard(output[0]) ? undefined : outLevel(output[0]);
    const rightOut = wildcard(output[1]) ? undefined : outLevel(output[1]);
    if (!leftOut && !rightOut) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: '输出至少需改写左字或右字之一（如 55 + 55 或 53 + X）',
      };
    }
    const changeParts = [
      leftOut ? `左改 ${leftOut}` : '左不变',
      rightOut ? `右改 ${rightOut}` : '右不变',
    ];
    return {
      ok: true,
      disabled: !rule.en,
      compiled: [{ type: 'pair', left, right, domain: 'word', left_out: leftOut, right_out: rightOut }],
      summary: `相邻 ${describeCat(left)} + ${describeCat(right)} → ${changeParts.join('、')}`,
      sampleTest: {
        tones: `${sampleLevel(left, 0)} + ${sampleLevel(right, 1)}`,
        word: '',
      },
    };
  }

  if (rule.type === 'word_pattern') {
    if (isLegacyCheckedCodaRow(rule)) {
      return {
        ok: false,
        disabled: !rule.en,
        legacySkipped: true,
        compiled: [],
        summary: '',
        error: '入声无闻除阻 [◌̚] 请在右侧「调型」页勾选，整词变调仅填写五度调序（如 44 + X + Y → 44 + 33 + 21）',
      };
    }
    if (input.length < 2 || !input[0]) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: '整词广用式触发须写「首字调 + X (+ Y)」（至少 2 字，如 44 + X + Y）',
      };
    }
    const head = wildcard(input[0]) ? '*' : resolveCat(input[0]);
    if (!head) {
      return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: `首字触发「${input[0]}」不是合法五度值、调类名称或通配符 X` };
    }
    const out = output.map(val => outLevel(val));
    if (out.length < 2 || !out.every((val): val is string => Boolean(val))) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: '整词广用式输出须给出每一位目标五度调值（如 44 + 33 + 21）',
      };
    }
    if (input.length !== out.length) {
      return {
        ok: false,
        disabled: !rule.en,
        compiled: [],
        summary: '',
        error: `触发字数（${input.length}）与输出字数（${out.length}）不一致`,
      };
    }
    const nonWildTail = input.slice(1).some(tok => !wildcard(tok));
    const suggested = [input[0], ...input.slice(1).map((_, i) => ['X', 'Y', 'Z'][i] ?? '*')].join(' + ');
    const fillers = Array.from({ length: out.length - 1 }, (_, i) => sampleLevel('*', (i + 1) % Math.max(1, categories.length)));
    return {
      ok: true,
      disabled: !rule.en,
      compiled: [{ type: 'word_pattern', head, length: out.length, out }],
      summary: `${out.length} 字词且首字 ${describeCat(head)} → 整词改 ${out.join(' + ')}`,
      warning: nonWildTail
        ? `整词广用式仅按首字调类与总字数匹配，后续位置按任意调处理，建议写作「${suggested}」`
        : undefined,
      sampleTest: {
        tones: [sampleLevel(head, 0), ...fillers].join(' + '),
        word: '',
      },
    };
  }

  // lexical
  if (!input.length || !input[0] || input.length > 2) {
    return {
      ok: false,
      disabled: !rule.en,
      compiled: [],
      summary: '',
      error: '词项特例触发须写「单字」或「字1/字2 + 后字调」（如 袋/盒/妹 或 一/不 + 51）',
    };
  }
  const words = input[0].split('/').map(part => part.trim()).filter(Boolean);
  if (!words.length) {
    return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: '请填写至少一个触发单字（多字用 / 分隔，如 袋/盒/妹）' };
  }
  const before = input[1] && !wildcard(input[1]) ? resolveCat(input[1]) : undefined;
  if (input[1] && !wildcard(input[1]) && !before) {
    return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: `未知后接调类「${input[1]}」，请填五度值、调类名称或 X` };
  }
  const changed = outLevel(output[0]);
  if (!changed) {
    return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: '词项特例输出须填目标五度调值（如 35 或 35 + 51）' };
  }
  if (output[1] && !wildcard(output[1]) && !outLevel(output[1])) {
    return { ok: false, disabled: !rule.en, compiled: [], summary: '', error: `输出后项「${output[1]}」不是合法五度值或通配符 X` };
  }
  const multiCharHan = words.find(w => [...w].length > 1 && /^\p{Script=Han}+$/u.test(w));
  const extraProseInOut = output[0] && !levels(output[0]) && !/^\[[0-5]{1,3}\]$/u.test(output[0]);
  let warning: string | undefined;
  if (multiCharHan) {
    warning = `「${multiCharHan}」含多个汉字；逐字切分音节时仅匹配单字，多字请用 / 分隔（如 袋/盒/妹）`;
  } else if (extraProseInOut) {
    warning = `脚本仅提取五度数字「${changed}」，建议输出直接写 ${changed}`;
  }
  const firstTone = categories[0]?.levels ?? '55';
  const altTone =
    (words[0] === '袋' ? categories.find(c => c.levels === '22')?.levels : undefined) ??
    categories.find((c, i) => i > 0 && c.levels !== changed && !c.checked)?.levels ??
    categories.find(c => c.levels !== changed)?.levels ??
    '22';
  const sampleWord = before
    ? `${words[0]}个`
    : (words[0] === '袋' ? '胶袋' : `阿${words[0]}`);
  const sampleTones = before
    ? `${altTone} + ${sampleLevel(before, 1)}`
    : `${firstTone} + ${altTone}`;
  return {
    ok: true,
    disabled: !rule.en,
    compiled: words.map(text => ({ type: 'lexical' as const, text, out: changed, before: before ? [before] : undefined })),
    summary: `遇到「${words.join(' / ')}」${before ? `且后接 ${describeCat(before)}` : ''} → 改 ${changed}`,
    warning,
    sampleTest: {
      tones: sampleTones,
      word: sampleWord,
    },
  };
}

export function inspectSandhiRule(rule: DialectSandhiRule, tones: readonly DialectTone[]): SandhiRuleInspection {
  const categories = buildBaseCategories(tones);
  return compileSingleSandhiRule(rule, categories);
}

export function coreDialect(profile: Pick<SavedDialect, 'id' | 'name' | 'tones' | 'sandhi'> & Partial<Pick<SavedDialect, 'base'>>): DialectTonePack {
  const categories = buildBaseCategories(profile.tones);
  const rules: SandhiRule[] = [];
  const dialectRules = profile.base === 'cmn' || profile.id === 'cmn' ? [] : profile.sandhi;
  for (const rule of dialectRules) {
    if (!rule.en) continue;
    const inspected = compileSingleSandhiRule(rule, categories);
    if (inspected.legacySkipped) continue;
    if (!inspected.ok) throw new Error(inspected.error || `未识别变调规则 ${rule.trig} → ${rule.out}`);
    rules.push(...inspected.compiled);
  }
  return { id: profile.id, name: profile.name, categories, sandhi: rules };
}

export interface DialectToken { text: string; key: string; phrase: number; domain: number; pause: number; readings: DialectLexiconEntry[] }
export function tokenizeDialect(text: string, lexicon: readonly DialectLexiconEntry[]): DialectToken[] {
  const dictionary = new Map<string, DialectLexiconEntry[]>();
  for (const row of lexicon) {
    const word = row.text.trim();
    if (!word || !row.ipa.trim()) continue;
    if (!dictionary.has(word)) dictionary.set(word, []);
    const variants = dictionary.get(word)!;
    if (!variants.some(other => other.ipa === row.ipa && other.tone === row.tone)) variants.push(row);
  }
  const words = [...dictionary.keys()].sort((a, b) => b.length - a.length);
  const tokens: DialectToken[] = [];
  let cursor = 0, phrase = 0, domain = 0;
  while (cursor < text.length) {
    const char = String.fromCodePoint(text.codePointAt(cursor)!);
    if (/\s/u.test(char)) { cursor += char.length; domain++; continue; }
    const textAt = words.find(word => text.startsWith(word, cursor));
    if (textAt) {
      tokens.push({ text: textAt, key: String(cursor), phrase, domain, pause: 0, readings: dictionary.get(textAt)! });
      cursor += textAt.length;
    } else if (/[\p{P}\u2026]/u.test(char)) {
      const prev = tokens.at(-1);
      if (prev) prev.pause = /[。！!?？]/u.test(char) ? 220 : 120;
      phrase++;
      domain++;
      cursor += char.length;
    } else {
      let fallbackReadings: DialectLexiconEntry[] = [];
      if (/^\p{Script=Han}$/u.test(char)) {
        const seen = new Set<string>();
        for (const altCh of zhScriptFallbackChars(char)) {
          const hits = dictionary.get(altCh);
          if (!hits) continue;
          for (const entry of hits) {
            const sig = `${entry.ipa}\u0000${entry.tone ?? ''}`;
            if (!seen.has(sig)) {
              seen.add(sig);
              fallbackReadings.push(entry);
            }
          }
        }
      }
      tokens.push({ text: char, key: String(cursor), phrase, domain, pause: 0, readings: fallbackReadings });
      cursor += char.length;
    }
  }
  return tokens;
}

export function planDialect(profile: SavedDialect, tokens: DialectToken[], choices: Record<string, number>) {
  let currentPack = coreDialect(profile);
  const toneData = new Map(profile.tones.map((tone, index) => [tone.id || `T${index + 1}`, tone]));
  const resolved = tokens.flatMap(token => {
    const reading = token.readings[choices[token.key] ?? 0];
    if (!reading) throw new Error(`「${token.text}」未收录在 ${profile.name}`);
    const syllables = reading.ipa.replace(/[^\S\n]+/gu, ' ').split(/[\s.·]+/u).map(part => part.replace(/^[\[/]+|[\]/]+$/gu, '')).filter(Boolean);
    const chars = [...token.text];
    if (!syllables.length || (syllables.length > 1 && chars.length > 1 && /^\p{Script=Han}+$/u.test(token.text) && chars.length !== syllables.length)) {
      throw new Error(`「${token.text}」的 IPA 缺少可确认的音节边界，请在词表中用空格分隔各音节`);
    }
    const declared = reading.tone?.split(/[,，+\s]+/u).filter(Boolean) ?? [];
    if (declared.length && declared.length !== syllables.length) throw new Error(`「${token.text}」的调类数与音节数不同`);
    return syllables.map((syllable, index) => {
      const marked = toneDigits(syllable).match(/[0-5]{1,3}$/u)?.[0] ?? writtenToneLevels(syllable);
      const tone = declared[index] || marked;
      const named = currentPack.categories.filter(cat => cat.id === tone || cat.label === tone);
      const matching = named.length ? named : currentPack.categories.filter(cat => cat.levels === tone && !cat.id.startsWith('level:'));
      if (matching.length > 1) throw new Error(`「${token.text}」的调值 ${tone} 对应多调类，请指定调类名称或编号`);
      let toneId = matching[0]?.id;
      if (!toneId && tone) {
        const raw = levels(tone);
        if (!raw) throw new Error(`「${token.text}」引用未知调类 ${tone}`);
        toneId = `level:${raw}`;
        if (!currentPack.categories.some(cat => cat.id === toneId)) {
          currentPack = { ...currentPack, categories: [...currentPack.categories, { id: toneId, label: raw, levels: raw, dur_scale: 1 }] };
        }
      }
      const text = chars.length === syllables.length ? chars[index] : token.text;
      return { word: text, ipa: syllable, toneId, domain: String(token.domain), phrase: token.phrase,
        pause: index === syllables.length - 1 ? token.pause : 0,
        candidates: syllables.length === 1 ? token.readings.map(item => item.ipa) : [],
        entry: reading,
        entrySyllableIndex: index,
        entrySyllableCount: syllables.length };
    });
  });
  const result = resolved.map(item => ({ ...item, levels: '', durScale: 1, f0: undefined as DialectTone['f0'], checked: false }));
  let start = 0;
  while (start < resolved.length) {
    if (!resolved[start].toneId) { start++; continue; }
    let end = start + 1;
    while (end < resolved.length && resolved[end].toneId && resolved[end].phrase === resolved[start].phrase) end++;
    const group = resolved.slice(start, end);
    const input: SandhiSyllableInput[] = group.map((item, index) => ({ text: item.word, tone_id: item.toneId!,
      domain_id: item.domain, is_prepausal: index === group.length - 1 }));
    const changed = applyDialectSandhi(currentPack, input);
    if (!changed.ok) throw new Error(changed.error.hint);
    for (const [i, out] of changed.value.entries()) {
      const tone = out.rewritten_by ? profile.tones.find(item => item.chao === out.levels) : toneData.get(out.original_tone_id);
      Object.assign(result[start + i], { levels: out.levels, durScale: out.dur_scale, f0: tone?.f0, checked: out.checked });
    }
    start = end;
  }
  return result;
}

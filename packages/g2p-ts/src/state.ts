import {tr} from './shims.ts';
import rawData from './ipa-data.json' with {type:'json'};
import {isUnt,untReading,untTranscription} from './unt.ts';
import {zhScriptFallbackChars} from './zh-fold.ts';

export const mappingStandards=[
  'Standard Chinese (Beijing)',
  'Standard Chinese (Beijing)严',
  'UntPhesoca宽',
  'UntPhesoca严',
] as const;
export const standards=[...mappingStandards,'汉语拼音'] as const;
export type MappingStandard=typeof mappingStandards[number];
export type IpaStandard=typeof standards[number];
export type DisplayMode='paired'|'ipa-only';
export type PageLayout='side-by-side'|'stacked';

type CompactRow=Array<string|number|null>;
interface RawData {
  schema_version:string;source_path:string;source_sha256:string;row_count:number;
  unique_character_count:number;duplicate_character_count:number;max_variants:number;
  columns:string[];rows:CompactRow[];
}
export interface IpaEntry {tone:number;pinyin:string;values:readonly (string|null)[]}
export interface MappedToken {kind:'mapped';index:number;char:string;value:string;entry:IpaEntry;variants:readonly IpaEntry[];selectedVariant:number;erhua?:boolean;baseChar?:string;canCombine?:boolean}
export interface LiteralToken {kind:'literal';index:number;char:string;newline:boolean}
export type ConversionToken=MappedToken|LiteralToken;
export interface VariantOption {index:number;pinyin:string;tone:number;toneLabel:string;value:string}
export interface MandarinIpaDraft {
  version:1;text:string;standard:IpaStandard;display:DisplayMode;layout:PageLayout;
  hanziSize:number;ipaSize:number;ipaSizeUserSet:boolean;gap:number;lineHeight:number;
  bold:boolean;italic:boolean;underline:boolean;selectedVariants:Record<string,number>;
  showTone:boolean;ipaColor:string;hanziColor:string;hanziFont:string;erhuaPairs:Record<string,boolean>;equalWidth:boolean;
  tableRevision?:number;
}

const data=rawData as RawData;
if(data.schema_version!=='m13-ipa-data/1'||data.row_count!==data.rows.length||data.columns.length!==3+mappingStandards.length||mappingStandards.some(name=>!data.columns.includes(name)))throw new Error(tr('modules.mandarin-ipa.text.eef49d1a8309'));
const standardColumn=new Map<MappingStandard,number>(mappingStandards.map(name=>[name,data.columns.indexOf(name)-3]));
const index=new Map<string,IpaEntry[]>();
const pinyinToneIndex=new Map<string,IpaEntry>();
const pinyinBaseIndex=new Map<string,IpaEntry>();
const validMandarinPinyins=new Set<string>();
const normPinyinKey=(py:string)=>py.trim().toLowerCase().replace(/u:/g,'ü').replace(/v/g,'ü');
for(const row of data.rows){
  const char=String(row[0]??''),entry:IpaEntry={tone:Number(row[1]),pinyin:String(row[2]??''),values:row.slice(3).map(value=>value==null?null:String(value))};
  const entries=index.get(char);if(entries)entries.push(entry);else index.set(char,[entry]);
  const pyKey=normPinyinKey(entry.pinyin);
  if(pyKey){
    validMandarinPinyins.add(pyKey);
    const ptKey=`${pyKey}:${entry.tone}`;
    if(!pinyinToneIndex.has(ptKey))pinyinToneIndex.set(ptKey,entry);
    if(!pinyinBaseIndex.has(pyKey))pinyinBaseIndex.set(pyKey,entry);
  }
}
export function mandarinCharacters(): readonly string[] { return [...index.keys()]; }

export interface MandarinParenAnnotation {
  pinyin?: string;
  /** Standard Mandarin tone number: 1..4 for lexical tones, 0 for neutral tone (5/0). */
  tone?: number;
  /** Canonical ASCII/Unicode annotation passed to Text2Prosody-Lite (e.g. `bu2`, `hang2`, `bu5`, `2`). */
  canonical: string;
}

const PINYIN_TONE_MARK_DECODE: Record<string, readonly [string, number]> = {
  ā: ['a', 1], á: ['a', 2], ǎ: ['a', 3], à: ['a', 4],
  ē: ['e', 1], é: ['e', 2], ě: ['e', 3], è: ['e', 4],
  ī: ['i', 1], í: ['i', 2], ǐ: ['i', 3], ì: ['i', 4],
  ō: ['o', 1], ó: ['o', 2], ǒ: ['o', 3], ò: ['o', 4],
  ū: ['u', 1], ú: ['u', 2], ǔ: ['u', 3], ù: ['u', 4],
  ǖ: ['ü', 1], ǘ: ['ü', 2], ǚ: ['ü', 3], ǜ: ['ü', 4],
};
const MANDARIN_TONE_CHAO: Record<number, string> = { 0: '', 1: '˥', 2: '˧˥', 3: '˨˩˦', 4: '˥˩' };

/**
 * Parse an inline Hanzi parenthetical reading/tone override such as `bu2`, `hang2`, `háng`, `nv3`, `2`, `0`, `5`.
 * Returns `null` for ordinary prose or English words so normal parenthetical text is never touched.
 */
export function parseMandarinParenAnnotation(rawInner: string): MandarinParenAnnotation | null {
  const trimmed = (rawInner ?? '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 10) return null;
  if (/^[0-5]$/u.test(trimmed)) {
    const rawDigit = Number(trimmed);
    const tone = rawDigit === 5 ? 0 : rawDigit;
    return { tone, canonical: String(rawDigit === 0 ? 5 : rawDigit) };
  }
  let toneFromMark: number | undefined;
  let decoded = '';
  for (const ch of trimmed) {
    const hit = PINYIN_TONE_MARK_DECODE[ch];
    if (hit) {
      if (toneFromMark !== undefined) return null;
      toneFromMark = hit[1];
      decoded += hit[0];
    } else {
      decoded += ch;
    }
  }
  const normalized = decoded.replace(/u:/g, 'ü');
  const match = /^([a-züv]+)([0-5]?)$/u.exec(normalized);
  if (!match) return null;
  const [, rawSyl, toneStr] = match;
  if (toneFromMark !== undefined && toneStr) return null;
  const pyKey = normPinyinKey(rawSyl);
  if (!validMandarinPinyins.has(pyKey)) return null;
  const rawDigit = toneStr ? Number(toneStr) : toneFromMark;
  const tone = rawDigit === undefined ? undefined : (rawDigit === 5 ? 0 : rawDigit);
  const canonicalTone = tone === undefined ? '' : String(tone === 0 ? 5 : tone);
  return {
    pinyin: pyKey,
    ...(tone !== undefined ? { tone } : {}),
    canonical: `${pyKey}${canonicalTone}`,
  };
}

/**
 * Remove valid inline Hanzi parenthetical pinyin/tone annotations (`不（bu2）` -> `不`) for language classification.
 */
export function stripMandarinParenAnnotations(text: string): string {
  return text.replace(
    /(\p{Script=Han})(?:\(([^()]{1,10})\)|（([^（）]{1,10})）)/gu,
    (full, han: string, half?: string, fullw?: string) =>
      parseMandarinParenAnnotation(half ?? fullw ?? '') ? han : full,
  );
}

/**
 * Resolve an explicit inline reading/tone override for a single Han character into ordered IPA choices.
 */
export function resolveMandarinPinyinOverride(
  char: string,
  override: MandarinParenAnnotation,
  standard: MappingStandard,
): { primary: string; choices: string[]; canonical: string } | null {
  const charEntries = index.get(char) ?? [];
  const baseChoices = charEntries
    .map((entry) => displayEntry(entry, standard, true))
    .filter((v) => v && v !== '?');

  let targetIpa: string | null = null;
  let canonical = override.canonical;

  if (override.pinyin) {
    const pyKey = normPinyinKey(override.pinyin);
    let tone = override.tone;
    if (tone === undefined) {
      const charMatch = charEntries.find((e) => normPinyinKey(e.pinyin) === pyKey);
      tone = charMatch ? charMatch.tone : 1;
      canonical = `${pyKey}${tone === 0 ? 5 : tone}`;
    }
    const exactChar = charEntries.find((e) => normPinyinKey(e.pinyin) === pyKey && e.tone === tone);
    const exactGlobal = exactChar ?? pinyinToneIndex.get(`${pyKey}:${tone}`);
    if (exactGlobal) {
      const val = displayEntry(exactGlobal, standard, true);
      if (val && val !== '?') targetIpa = val;
    }
    if (!targetIpa) {
      const baseEntry = charEntries.find((e) => normPinyinKey(e.pinyin) === pyKey) ?? pinyinBaseIndex.get(pyKey);
      if (baseEntry) {
        const bare = displayEntry(baseEntry, standard, false);
        if (bare && bare !== '?') {
          targetIpa = `${bare}${MANDARIN_TONE_CHAO[tone] ?? ''}`;
        }
      }
    }
  } else if (override.tone !== undefined) {
    const exactChar = charEntries.find((e) => e.tone === override.tone);
    if (exactChar) {
      const val = displayEntry(exactChar, standard, true);
      if (val && val !== '?') targetIpa = val;
    }
    if (!targetIpa && charEntries.length > 0) {
      const bare = displayEntry(charEntries[0], standard, false);
      if (bare && bare !== '?') {
        targetIpa = `${bare}${MANDARIN_TONE_CHAO[override.tone] ?? ''}`;
      }
    }
  }

  if (!targetIpa) return null;
  const choices = [targetIpa, ...baseChoices.filter((c) => c !== targetIpa)];
  return { primary: targetIpa, choices, canonical };
}

const toneMarks:Record<string,readonly string[]>={
  a:['ā','á','ǎ','à','a'],e:['ē','é','ě','è','e'],i:['ī','í','ǐ','ì','i'],
  o:['ō','ó','ǒ','ò','o'],u:['ū','ú','ǔ','ù','u'],'ü':['ǖ','ǘ','ǚ','ǜ','ü'],v:['ǖ','ǘ','ǚ','ǜ','ü'],
};

export function addToneMark(pinyin:string,tone:number){
  if(!pinyin||tone<1||tone>5||tone===0)return pinyin;
  const lower=pinyin.toLowerCase();let target=-1;
  for(let i=0;i<lower.length;i++)if(lower[i]==='a'||lower[i]==='e'){target=i;break;}
  if(target<0){const ou=lower.indexOf('ou');if(ou>=0)target=ou;}
  if(target<0)for(let i=lower.length-1;i>=0;i--)if('aeiouüv'.includes(lower[i])){target=i;break;}
  if(target<0)return pinyin;const mark=toneMarks[lower[target]]?.[tone-1];
  return mark?pinyin.slice(0,target)+mark+pinyin.slice(target+1):pinyin;
}

export function displayEntry(entry:IpaEntry,standard:IpaStandard,showTone=true){
  if(standard==='汉语拼音'){const pinyin=entry.pinyin.replace(/v/g,'ü');return showTone&&entry.tone!==0?addToneMark(pinyin,entry.tone):pinyin;}
  const value=entry.values[standardColumn.get(standard as MappingStandard)!]||'?';return showTone?value:value.replace(/[˥˦˧˨˩]+$/u,'');
}
export const variantKey=(char:string,position:number)=>`${char}_${position}`;
export function convertText(text:string,standard:IpaStandard,selectedVariants:Readonly<Record<string,number>>={},showTone=true,erhuaPairs:Readonly<Record<string,boolean>>={}):ConversionToken[]{
  const result:ConversionToken[]=[];
  [...text].forEach((char,position)=>{
    let variants=index.get(char);
    if(!variants?.length&&/^\p{Script=Han}$/u.test(char)){
      const merged:IpaEntry[]=[];
      const seen=new Set<string>();
      for(const altCh of zhScriptFallbackChars(char)){
        const altEntries=index.get(altCh);
        if(!altEntries?.length)continue;
        for(const item of altEntries){
          const sig=`${item.pinyin}:${item.tone}`;
          if(!seen.has(sig)){
            seen.add(sig);
            merged.push(item);
          }
        }
      }
      if(merged.length)variants=merged;
    }
    if(!variants?.length){result.push({kind:'literal',index:position,char,newline:char==='\n'});return;}
    const requested=selectedVariants[variantKey(char,position)],selected=Number.isInteger(requested)&&requested>=0&&requested<variants.length?requested:0;
    const entry=variants[selected];result.push({kind:'mapped',index:position,char,value:displayEntry(entry,standard,showTone),entry,variants,selectedVariant:selected});
  });
  if(!isUnt(standard))return result;
  const combined:ConversionToken[]=[];
  for(let i=0;i<result.length;i++){
    const token=result[i],next=result[i+1];
    if(token.kind==='mapped'&&next?.kind==='mapped'&&['儿','兒'].includes(next.char)&&next.entry.pinyin==='er'&&next.entry.tone===2){
      const value=untTranscription(token.entry.pinyin,token.entry.tone,standard==='UntPhesoca严',token.char,true);
      if(value){
        token.canCombine=true;
        if(erhuaPairs[variantKey(token.char,token.index)]){
          combined.push({...token,char:token.char+next.char,baseChar:token.char,erhua:true,value:showTone?value:value.replace(/[˥˦˧˨˩]+$/u,'')});i++;continue;
        }
      }
    }
    combined.push(token);
  }
  return combined;
}
export function variantsFor(token:MappedToken,standard:IpaStandard,showTone=true):VariantOption[]{
  return token.variants.map((entry,index)=>{
    const erhua=token.erhua?untTranscription(entry.pinyin,entry.tone,standard==='UntPhesoca严',token.baseChar,true):null;
    const value=erhua?(showTone?erhua:erhua.replace(/[˥˦˧˨˩]+$/u,'')):displayEntry(entry,standard,showTone);
    const reading=isUnt(standard)?untReading(entry.pinyin,entry.tone,token.baseChar??token.char):entry;
    return {index,pinyin:reading.pinyin,tone:reading.tone,toneLabel:reading.tone===0?tr('modules.mandarin-ipa.text.67436511c305'):String(reading.tone),value};
  });
}
export function createDraft():MandarinIpaDraft{return {version:1,text:'',standard:'UntPhesoca宽',display:'paired',layout:'side-by-side',hanziSize:24,ipaSize:16,ipaSizeUserSet:false,gap:0,lineHeight:1.8,bold:false,italic:false,underline:false,selectedVariants:{},showTone:true,ipaColor:'',hanziColor:'',hanziFont:'',erhuaPairs:{},equalWidth:false};}

import type { ArticulatoryPose } from './ptb-ipa-presets';
import { t } from '@/i18n';

export interface DialectTone {
  id?: string;
  name: string;
  chao: string;
  pts: number[];
  checked: boolean;
  f0?: { u: number; hz: number }[];
}

export interface DialectSandhiRule {
  en: boolean;
  type: 'lexical' | 'word_pattern' | 'pair';
  trig: string;
  out: string;
  note: string;
}

export interface DialectPack {
  name: string;
  summary: string;
  closureNote: string;
  pose: ArticulatoryPose;
  tones: DialectTone[];
  sandhi: DialectSandhiRule[];
  phrases: Record<string, [string, string]>;
}

export const DIALECT_PACKS: Record<string, DialectPack> = {
  "yue": {
    get name() { return t('dialect.pack.yue.name'); },
    get summary() { return t('dialect.pack.yue.summary'); },
    get closureNote() { return t('dialect.pack.yue.closureNote'); },
    "pose": {
      "TCX": 0.35,
      "TCY": 0.15,
      "TTX": 4.1,
      "TTY": 1.55,
      "TBX": 2.6,
      "TBY": 0.8,
      "LD": 0.45,
      "LP": 0,
      "JA": -1.45,
      "VO": 0,
      "HX": 0.5,
      "HY": -4.5,
      "JX": -0.1,
      "VS": 0.1,
      "TS1": 0.4,
      "TS2": 0.45,
      "TS3": 0,
      "F0": 215,
      "PR": 480,
      "XB": -0.01,
      "XT": 0.01,
      "CA": -0.03,
      "LAG": 1,
      "RA": 0.2,
      "PS": 0,
      "FL": 10,
      "SHIM": 8
    },
    "tones": [
      {
        get name() { return t('dialect.tone.yinping'); },
        "chao": "55",
        "pts": [
          22,
          22,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinshang'); },
        "chao": "35",
        "pts": [
          62,
          42,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinqu'); },
        "chao": "33",
        "pts": [
          62,
          62,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangping'); },
        "chao": "21",
        "pts": [
          82,
          92,
          102
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangshang'); },
        "chao": "23",
        "pts": [
          82,
          72,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangqu'); },
        "chao": "22",
        "pts": [
          82,
          82,
          82
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.shangyinru'); },
        "chao": "5",
        "pts": [
          22,
          22,
          22
        ],
        "checked": true
      },
      {
        get name() { return t('dialect.tone.xiayinru'); },
        "chao": "3",
        "pts": [
          62,
          62,
          62
        ],
        "checked": true
      },
      {
        get name() { return t('dialect.tone.yangru'); },
        "chao": "2",
        "pts": [
          82,
          82,
          82
        ],
        "checked": true
      }
    ],
    "sandhi": [
      {
        "en": true,
        "type": "pair",
        "trig": "53 + 55",
        "out": "55 + 55",
        get note() { return t('dialect.pack.yue.sandhi0'); }
      },
      {
        "en": true,
        "type": "lexical",
        "trig": "袋/盒/妹",
        "out": "35",
        get note() { return t('dialect.pack.yue.sandhi1'); }
      }
    ],
    get phrases(): Record<string, [string, string]> {
      return {
        "一杯白水": ["[jɐt̚⁵ pui⁵⁵ paːk̚² sɵy³⁵]", t('dialect.pack.yue.phrase0')],
        "粤语研究": ["[jyːt̚² jyː²³ jiːn²¹ kɐu³³]", t('dialect.pack.yue.phrase1')],
        "胶袋": ["[kaːu⁵⁵ tɔːi²²]", t('dialect.pack.yue.phrase2')],
      };
    }
  },
  "nan": {
    get name() { return t('dialect.pack.nan.name'); },
    get summary() { return t('dialect.pack.nan.summary'); },
    get closureNote() { return t('dialect.pack.nan.closureNote'); },
    "pose": {
      "TCX": -0.3,
      "TCY": -0.6,
      "TTX": 3.1,
      "TTY": -0.85,
      "TBX": 1.8,
      "TBY": -0.25,
      "LD": 1.05,
      "LP": 0.05,
      "JA": -2.75,
      "VO": 0.78,
      "HX": 0.45,
      "HY": -4.6,
      "JX": -0.15,
      "VS": 0.65,
      "TS1": 0.35,
      "TS2": 0.4,
      "TS3": 0,
      "F0": 158,
      "PR": 720,
      "XB": 0.018,
      "XT": 0.025,
      "CA": 0.02,
      "LAG": 1.15,
      "RA": 0.45,
      "PS": 0.16,
      "FL": 18,
      "SHIM": 12
    },
    "tones": [
      {
        get name() { return t('dialect.tone.yinping'); },
        "chao": "33",
        "pts": [
          62,
          62,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangping'); },
        "chao": "55",
        "pts": [
          22,
          22,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinshang'); },
        "chao": "53",
        "pts": [
          22,
          38,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangshang'); },
        "chao": "35",
        "pts": [
          62,
          42,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinqu'); },
        "chao": "213",
        "pts": [
          82,
          102,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangqu'); },
        "chao": "11",
        "pts": [
          102,
          102,
          102
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinru'); },
        "chao": "2",
        "pts": [
          82,
          82,
          82
        ],
        "checked": true
      },
      {
        get name() { return t('dialect.tone.yangru'); },
        "chao": "5",
        "pts": [
          22,
          22,
          22
        ],
        "checked": true
      }
    ],
    "sandhi": [
      {
        "en": true,
        "type": "pair",
        "trig": "213 + X",
        "out": "53 + X",
        get note() { return t('dialect.pack.nan.sandhi0'); }
      },
      {
        "en": true,
        "type": "pair",
        "trig": "53 + X",
        "out": "35 + X",
        get note() { return t('dialect.pack.nan.sandhi1'); }
      }
    ],
    get phrases(): Record<string, [string, string]> {
      return {
        "食饱未": ["[tsiaʔ⁵⁻² pa⁵³ bue¹¹]", t('dialect.pack.nan.phrase0')],
        "潮汕话": ["[tio⁵⁵⁻¹¹ swã³³ ue¹¹]", t('dialect.pack.nan.phrase1')],
      };
    }
  },
  "wuu": {
    get name() { return t('dialect.pack.wuu.name'); },
    get summary() { return t('dialect.pack.wuu.summary'); },
    get closureNote() { return t('dialect.pack.wuu.closureNote'); },
    "pose": {
      "TCX": 0.55,
      "TCY": 0.15,
      "TTX": 3.4,
      "TTY": -0.45,
      "TBX": 2.1,
      "TBY": 0.2,
      "LD": 0.62,
      "LP": 0.28,
      "JA": -2.1,
      "VO": 0,
      "HX": 0.45,
      "HY": -4.6,
      "JX": -0.15,
      "VS": 0.15,
      "TS1": 0.35,
      "TS2": 0.42,
      "TS3": 0,
      "F0": 168,
      "PR": 740,
      "XB": 0.015,
      "XT": 0.024,
      "CA": 0.012,
      "LAG": 1.18,
      "RA": 0.55,
      "PS": 0.15,
      "FL": 18,
      "SHIM": 12
    },
    "tones": [
      {
        get name() { return t('dialect.tone.yinping'); },
        "chao": "44",
        "pts": [
          42,
          42,
          42
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangping'); },
        "chao": "223",
        "pts": [
          82,
          82,
          62
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yinru'); },
        "chao": "4",
        "pts": [
          42,
          42,
          42
        ],
        "checked": true
      }
    ],
    "sandhi": [
      {
        "en": true,
        "type": "word_pattern",
        "trig": "44 + X + Y",
        "out": "44 + 33 + 21",
        get note() { return t('dialect.pack.wuu.sandhi0'); }
      }
    ],
    get phrases(): Record<string, [string, string]> {
      return {
        "苏州话": ["[səu⁴⁴ tsøʏ³³ ɦo²¹]", t('dialect.pack.wuu.phrase0')],
      };
    }
  },
  "cmn": {
    get name() { return t('dialect.pack.cmn.name'); },
    get summary() { return t('dialect.pack.cmn.summary'); },
    get closureNote() { return t('dialect.pack.cmn.closureNote'); },
    "pose": {
      "TCX": 0.55,
      "TCY": 0.15,
      "TTX": 3.4,
      "TTY": -0.45,
      "TBX": 2.1,
      "TBY": 0.2,
      "LD": 0.62,
      "LP": 0.28,
      "JA": -2.1,
      "VO": 0,
      "HX": 0.45,
      "HY": -4.6,
      "JX": -0.15,
      "VS": 0.15,
      "TS1": 0.35,
      "TS2": 0.42,
      "TS3": 0,
      "F0": 168,
      "PR": 740,
      "XB": 0.015,
      "XT": 0.024,
      "CA": 0.012,
      "LAG": 1.18,
      "RA": 0.45,
      "PS": 0.15,
      "FL": 18,
      "SHIM": 12
    },
    "tones": [
      {
        get name() { return t('dialect.tone.yinping'); },
        "chao": "55",
        "pts": [
          22,
          22,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.yangping'); },
        "chao": "35",
        "pts": [
          62,
          42,
          22
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.shangsheng'); },
        "chao": "214",
        "pts": [
          82,
          104,
          42
        ],
        "checked": false
      },
      {
        get name() { return t('dialect.tone.qusheng'); },
        "chao": "51",
        "pts": [
          22,
          62,
          102
        ],
        "checked": false
      }
    ],
    "sandhi": [
      {
        "en": true,
        "type": "pair",
        "trig": "214 + 214",
        "out": "35 + 214",
        get note() { return t('dialect.pack.cmn.sandhi0'); }
      },
      {
        "en": true,
        "type": "lexical",
        "trig": "一/不 + 51",
        "out": "35 + 51",
        get note() { return t('dialect.pack.cmn.sandhi1'); }
      }
    ],
    get phrases(): Record<string, [string, string]> {
      return {
        "你好": ["[ni²¹⁴⁻³⁵ xau²¹⁴]", t('dialect.pack.cmn.phrase0')],
      };
    }
  }
};

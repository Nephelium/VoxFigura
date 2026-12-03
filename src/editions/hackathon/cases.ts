import { publicAssetUrl } from '@/utils/asset-url';
import type { TractPoseExtras } from '@/data/ptb-ipa-presets';
import { ZHIHU_EXPLORE_KEYWORD_POOL } from './zhihu-keyword-pool.mjs';

import type { ArticulatoryPose as ExplorePose } from '@/data/ptb-ipa-presets';
export type { ArticulatoryPose as ExplorePose } from '@/data/ptb-ipa-presets';

export interface ExploreCase {
  id: string;
  chip: string;
  domainLabel: string;
  word: string;
  ipa: string;
  ipaA?: string;
  ipaB?: string;
  question: string;
  url: string;
  labelA: string;
  labelB: string;
  poseA: ExplorePose;
  poseB: ExplorePose;
  extrasA?: Partial<TractPoseExtras>;
  extrasB?: Partial<TractPoseExtras>;
  kanshanTip: string;
}

const phonationCarrier = {
  TCX: 1, TCY: -1.7, TTX: 4.447, TTY: -1.194, TBX: 2.399, TBY: -0.575,
  TRX: -2.86, TRY: -2.986, LD: 1.5, LP: 0.072, JA: -4.5,
  VO: -0.1, HX: 0.133, HY: -3.939, JX: 0, VS: 0.4, TS1: 0.3, TS2: 0, TS3: 0.149,
  F0: 160, PR: 740, LAG: 1.15, RA: 0.45, PS: 0.15, FL: 0, SHIM: 0,
};

export const EXPLORE_DEMO_NOTES: Record<string, readonly string[]> = {
  swan: [
    '在重叠对比中同步或交替试听，可开启 0.5× 慢放或拖动发音进度，观察嘴唇、舌体与软腭怎样变化。',
    '两段录音从起音播放到韵尾释放并回归静息。同步试听时左声道为算、右声道为 swan，交替试听则先后居中播放。',
  ],
  khoomei: [
    '打开 H(f) 共振谱，分别查看两个构型的共振位置。拖动舌背和舌尖，观察共振峰随声道形状的变化。',
    '模型计算的是声道对各频率的响应。呼麦录音里可听到的泛音还与发声源有关。',
  ],
  creaky: [
    '对比常态 [a]、气声 [a̤] 与嘎裂 [a̰]：三者保持同一元音口腔构型，通过声带上下缘位移、后裂隙与低频脉冲调节呈现不同嗓音音质。',
    '常态与气声使用内置实录对照，嘎裂声由当前本地声源按标准 VoQS 声门锚点实时合成。',
  ],
  cantonese: [
    '这个实验提供一组用于观察入声韵尾闭塞的对照构型。拖动过渡条时，可把声道形状与 A(x) 曲线一同查看，找出变窄的部位。',
  ],
  voqs: [
    '拖动底部鼻化度 VO 滑块或 0%→100% 过渡条，观察软腭下降后鼻腔耦合带来的反共振零点变化；如需细调全部声门参数，可一键带入科研工作台。',
  ],
};

export const EXPLORE_CASES: ExploreCase[] = [
  {
    "id": "swan",
    "chip": "算 vs swan",
    "domainLabel": "跨语言对比",
    "word": "汉语“算”",
    "ipa": "[swan⁵¹]",
    "ipaA": "[swan⁵¹]",
    "ipaB": "[swɒn]",
    "question": "造成汉语“算”和英语“swan”听感差异的是什么？这种细微区别怎么用IPA表示？",
    "url": "https://www.zhihu.com/question/664643748/answer/3598793264",
    "labelA": "音 A · 汉语“算” [swan⁵¹]",
    "labelB": "音 B · 英语“swan” [swɒn]",
    "poseA": {
      "TCX": 1.0,
      "TCY": -1.7,
      "TTX": 4.447,
      "TTY": -1.194,
      "TBX": 2.399,
      "TBY": -0.575,
      "TRX": -2.86,
      "TRY": -2.986,
      "LD": 1.5,
      "LP": 0.072,
      "JA": -4.5,
      "VO": -0.1,
      "HX": 0.133,
      "HY": -3.939,
      "JX": 0,
      "VS": 0.4,
      "TS1": 0.3,
      "TS2": 0,
      "TS3": 0.149,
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
    "poseB": {
      "TCX": -0.394,
      "TCY": -2.45,
      "TTX": 4.273,
      "TTY": -1.414,
      "TBX": 2.35,
      "TBY": -0.889,
      "TRX": -2.473,
      "TRY": -3.136,
      "LD": 1.8,
      "LP": 0.5,
      "JA": -6.813,
      "VO": -0.1,
      "HX": 0.119,
      "HY": -4.405,
      "JX": -0.04,
      "VS": 0.64,
      "TS1": 0.21,
      "TS2": 0.049,
      "TS3": 0.121,
      "F0": 142,
      "PR": 780,
      "XB": 0.014,
      "XT": 0.022,
      "CA": 0.01,
      "LAG": 1.12,
      "RA": 0.48,
      "PS": 0.18,
      "FL": 16,
      "SHIM": 10
    },
    "kanshanTip": "同步试听两段原音，或拖动发音进度，查看重叠轮廓的差异。"
  },
  {
    "id": "khoomei",
    "chip": "呼麦共振峰",
    "domainLabel": "声乐物理",
    "word": "呼麦调谐",
    "ipa": "[ə˞]",
    "ipaA": "[ə]",
    "ipaB": "[ə˞]",
    "question": "呼麦是怎么一个人同时唱出两个声部的？舌位在声道里调出了哪两个共振峰？",
    "url": "https://www.zhihu.com/search?type=content&q=%E5%91%BC%E9%BA%A6%20%E5%85%B1%E6%8C%AF%E5%B3%B0",
    "labelA": "音 A · 常态音 [ə]",
    "labelB": "音 B · 呼麦尖峰 [ə˞]",
    "poseA": {
      "TCX": 0.7,
      "TCY": -1.913,
      "TTX": 4.587,
      "TTY": -1.305,
      "TBX": 3.06,
      "TBY": -0.386,
      "TRX": -1.781,
      "TRY": -2.448,
      "LD": 0.952,
      "LP": 0.027,
      "JA": -4.344,
      "VO": -0.1,
      "HX": 0.526,
      "HY": -5.179,
      "JX": -0.09,
      "VS": 0.461,
      "TS1": 0.234,
      "TS2": 0.212,
      "TS3": 0.235,
      "F0": 130,
      "PR": 760,
      "XB": 0.015,
      "XT": 0.02,
      "CA": 0.01,
      "LAG": 1.1,
      "RA": 0.4,
      "PS": 0.1,
      "FL": 15,
      "SHIM": 10
    },
    "poseB": {
      "TCX": 0.48,
      "TCY": -1.91,
      "TTX": 3.38,
      "TTY": 0.68,
      "TBX": 2.4,
      "TBY": -0.32,
      "TRX": -1.815,
      "TRY": -2.468,
      "LD": 0.86,
      "LP": 0.24,
      "JA": -3.55,
      "VO": -0.1,
      "HX": 0.31,
      "HY": -4.79,
      "JX": -0.025,
      "VS": 0.7,
      "TS1": 0.214,
      "TS2": 0.095,
      "TS3": 0.105,
      "F0": 96,
      "PR": 980,
      "XB": -0.01,
      "XT": 0.008,
      "CA": -0.02,
      "LAG": 1.3,
      "RA": 0.32,
      "PS": -0.12,
      "FL": 12,
      "SHIM": 8
    },
    "kanshanTip": "打开中间 H(f) 曲线，上下拖动舌尖点就能看高频尖峰跟着移动。"
  },
  {
    "id": "creaky",
    "chip": "嘎裂与气声",
    "domainLabel": "发声类型",
    "word": "常态与气声",
    "ipa": "[a] / [a̤]",
    "ipaA": "[a]",
    "ipaB": "[a̤]",
    "question": "声乐与语音学里常说的“嘎裂声”“气声”“挤压嗓音”在声门上到底差在哪？",
    "url": "https://www.zhihu.com/search?type=content&q=%E5%98%8E%E8%A3%82%20%E5%81%87%E5%A3%B0",
    "labelA": "音 A · 常态 [a]",
    "labelB": "音 B · 气声 [a̤]",
    "poseA": { ...phonationCarrier, XB: 0.01, XT: 0.02, CA: 0.01 },
    "poseB": { ...phonationCarrier, XB: 0.08, XT: 0.11, CA: 0.12 },
    "kanshanTip": "依次听常态 [a]、气声 [a̤] 与嘎裂 [a̰]，留意漏气感与低频脉冲质感差异。"
  },
  {
    "id": "cantonese",
    "chip": "粤语入声",
    "domainLabel": "湾区方言",
    "word": "粤语入声“百”",
    "ipa": "[paːt̚]",
    "ipaA": "[pa]",
    "ipaB": "[paːt̚]",
    "question": "粤语的 -p/-t/-k 入声韵尾为什么听起来短促顿挫？和普通话韵尾区别在哪？",
    "url": "https://www.zhihu.com/search?type=content&q=%E7%B2%A4%E8%AF%AD%20%E5%85%A5%E5%A3%B0",
    "labelA": "音 A · 普通话 [pa]",
    "labelB": "音 B · 粤语入声 [paːt̚]",
    "poseA": {
      "TCX": 1.0,
      "TCY": -1.7,
      "TTX": 4.447,
      "TTY": -1.194,
      "TBX": 2.399,
      "TBY": -0.575,
      "TRX": -2.86,
      "TRY": -2.986,
      "LD": 1.5,
      "LP": 0.072,
      "JA": -4.5,
      "VO": -0.1,
      "HX": 0.133,
      "HY": -3.939,
      "JX": 0,
      "VS": 0.4,
      "TS1": 0.3,
      "TS2": 0,
      "TS3": 0.149,
      "F0": 175,
      "PR": 720,
      "XB": 0.015,
      "XT": 0.022,
      "CA": 0.01,
      "LAG": 1.1,
      "RA": 0.45,
      "PS": 0.15,
      "FL": 15,
      "SHIM": 10
    },
    "poseB": {
      "TCX": 1.689,
      "TCY": -2.476,
      "TTX": 4.752,
      "TTY": -0.23,
      "TBX": 4.601,
      "TBY": 0.401,
      "TRX": -1.829,
      "TRY": -2.476,
      "LD": 0.994,
      "LP": 0.072,
      "JA": -3.269,
      "VO": -0.1,
      "HX": 0.227,
      "HY": -4.646,
      "JX": 0,
      "VS": 0.8,
      "TS1": 0.206,
      "TS2": 0.038,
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
    "extrasB": {
      "tongue_shape": [
        0.5,
        0.011597764492034923,
        -0.5,
        -0.16996145248413086
      ]
    },
    "kanshanTip": "打开双音对比，对比末尾音 B 如何瞬间封闭声道前腔且不释放气流。"
  },
  {
    "id": "voqs",
    "chip": "VoQS 音质",
    "domainLabel": "音标体系",
    "word": "鼻化与音质",
    "ipa": "[ã]",
    "ipaA": "[a]",
    "ipaB": "[ã]",
    "question": "VoQS（嗓音音质符号系统）的鼻化、气声、喉化在实际发声器官上对应哪些控制参数？",
    "url": "https://www.zhihu.com/search?type=content&q=VoQS",
    "labelA": "音 A · 口元音 [a]",
    "labelB": "音 B · 鼻化 [ã]",
    "poseA": {
      "TCX": 1.0,
      "TCY": -1.7,
      "TTX": 4.447,
      "TTY": -1.194,
      "TBX": 2.399,
      "TBY": -0.575,
      "TRX": -2.86,
      "TRY": -2.986,
      "LD": 1.5,
      "LP": 0.072,
      "JA": -4.5,
      "VO": -0.1,
      "HX": 0.133,
      "HY": -3.939,
      "JX": 0,
      "VS": 0.4,
      "TS1": 0.3,
      "TS2": 0,
      "TS3": 0.149,
      "F0": 160,
      "PR": 740,
      "XB": 0.015,
      "XT": 0.022,
      "CA": 0.01,
      "LAG": 1.15,
      "RA": 0.45,
      "PS": 0.15,
      "FL": 16,
      "SHIM": 10
    },
    "poseB": {
      "TCX": 1.0,
      "TCY": -1.7,
      "TTX": 4.447,
      "TTY": -1.194,
      "TBX": 2.399,
      "TBY": -0.575,
      "TRX": -2.86,
      "TRY": -2.986,
      "LD": 1.5,
      "LP": 0.072,
      "JA": -4.5,
      "VO": 0.62,
      "HX": 0.133,
      "HY": -3.939,
      "JX": 0,
      "VS": 0.65,
      "TS1": 0.3,
      "TS2": 0,
      "TS3": 0.149,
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
    "kanshanTip": "拖动底部「鼻化度 VO」滑块或过渡条，观察软腭下降与 H(f) 反共振零点变化。"
  }
];

export const RANDOM_ZHIHU_KEYWORDS: string[] = [...ZHIHU_EXPLORE_KEYWORD_POOL];

export const KANSHAN_ASSETS = {
  "idle": {
    "url": publicAssetUrl('/assets/kanshan/idle.gif'),
    "tag": "在线伴读"
  },
  "greet": {
    "url": publicAssetUrl('/assets/kanshan/greet.gif'),
    "tag": "热情挥手"
  },
  "computer": {
    "url": publicAssetUrl('/assets/kanshan/computer.gif'),
    "tag": "查阅知乎"
  },
  "sway": {
    "url": publicAssetUrl('/assets/kanshan/sway.gif'),
    "tag": "随韵发音"
  },
  "dribble": {
    "url": publicAssetUrl('/assets/kanshan/dribble.gif'),
    "tag": "示范节奏"
  },
  "sleepy": {
    "url": publicAssetUrl('/assets/kanshan/sleepy.gif'),
    "tag": "待机休息"
  },
  "sheets": [
    publicAssetUrl('/assets/kanshan/sheet-1.jpg'),
    publicAssetUrl('/assets/kanshan/sheet-2.jpg'),
    publicAssetUrl('/assets/kanshan/sheet-3.jpg')
  ]
} as const;

export const KANSHAN_QUIPS: string[] = [
  "把舌背往后拉一点，F2 共振峰会立刻降下来，试着拖拖声道视图控制点。",
  "拖动底部过渡条时可同步观察声道形变与 H(f) / F1–F2 共振峰位移。",
  "点顶部「带入工作台」可把当前构型或音标送到科研工作台做更细的音素与声门调节。",
  "声道重建使用当前可用的引擎，设置页可查看连接状态。"
];

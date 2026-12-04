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
      "TCX": -0.462,
      "TCY": -1.65,
      "TTX": 3.603,
      "TTY": -1.068,
      "TBX": 1.163,
      "TBY": -0.584,
      "TRX": -1.73,
      "TRY": -3.35,
      "LD": 0.626,
      "LP": 0.545,
      "JA": -3.868,
      "VO": -0.058,
      "HX": 0.627,
      "HY": -5.177,
      "JX": -0.09,
      "VS": 0.62,
      "TS1": 0.204,
      "TS2": 0.112,
      "TS3": 0.141,
      "F0": 168.6,
      "PR": 1172.3,
      "XB": 0.045,
      "XT": 0.043,
      "CA": 0.019,
      "LAG": 1.27,
      "RA": 0.88,
      "PS": 0.02,
      "FL": 8.3,
      "SHIM": 2.5
    },
    "poseB": {
      "TCX": -0.8,
      "TCY": -2.111,
      "TTX": 3.234,
      "TTY": -1.239,
      "TBX": 1.36,
      "TBY": -1.737,
      "TRX": -2.388,
      "TRY": -3.653,
      "LD": 1.09,
      "LP": 0.241,
      "JA": -5.273,
      "VO": -0.048,
      "HX": 0.506,
      "HY": -4.624,
      "JX": -0.125,
      "VS": 0.674,
      "TS1": 0.181,
      "TS2": 0.116,
      "TS3": 0.086,
      "F0": 128.9,
      "PR": 1270.5,
      "XB": 0.044,
      "XT": 0.039,
      "CA": 0.021,
      "LAG": 1.39,
      "RA": 0.83,
      "PS": 0.02,
      "FL": 7.7,
      "SHIM": 3.8
    },
    "kanshanTip": "同步试听两段原音，或拖动发音进度，查看重叠轮廓的差异。"
  },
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

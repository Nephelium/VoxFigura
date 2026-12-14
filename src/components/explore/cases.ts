import type { TractPoseExtras, ArticulatoryPose as ExplorePose } from '@/data/ptb-ipa-presets';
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
  labelA: string;
  labelB: string;
  poseA: ExplorePose;
  poseB: ExplorePose;
  extrasA?: Partial<TractPoseExtras>;
  extrasB?: Partial<TractPoseExtras>;
  tip: string;
}

const PHONATION_MODAL_POSE: ExplorePose = {
  TCX: 1, TCY: -1.7, TTX: 4.447, TTY: -1.194, TBX: 2.399, TBY: -0.575,
  TRX: -2.86, TRY: -2.986, LD: 1.5, LP: 0.072, JA: -4.5,
  VO: -0.1, HX: 0.133, HY: -3.939, JX: 0, VS: 0.4, TS1: 0.3, TS2: 0, TS3: 0.149,
  F0: 160, PR: 740, XB: 0.04, XT: 0.04, CA: 0.016, LAG: 1.15, RA: 0.45, PS: 0.15, FL: 0, SHIM: 0,
};

const PHONATION_BREATHY_POSE: ExplorePose = {
  ...PHONATION_MODAL_POSE,
  CA: 0.058,
  XB: 0.052,
  XT: 0.055,
  PR: 920,
  F0: 148,
};

export const EXPLORE_DEMO_NOTES: Record<string, readonly string[]> = {
  swan: [
    '在重叠对比中同步或交替试听，可开启 0.5× 慢放或拖动发音进度，观察嘴唇、舌体与软腭怎样变化。',
    '两段对比从起音到韵尾释放平滑衔接，对比普通话合口前低元音与英式后低圆唇元音的共振差异。',
  ],
  phonation: [
    '在相同口腔元音 [a] 构型下，重点调节声门后端裂隙（CA）与声门下压，听辨常态浊声、气声与嘎裂声的区别。',
  ],
};

export const EXPLORE_CASES: ExploreCase[] = [
  {
    id: 'swan',
    chip: '算 vs swan',
    domainLabel: '跨语言对比',
    word: '汉语“算”',
    ipa: '[swan⁵¹]',
    ipaA: '[swan⁵¹]',
    ipaB: '[swɒn]',
    question: '普通话「算」[swan⁵¹] 与英语「swan」[swɒn] 在唇形与舌后缩上的细微差异',
    labelA: '音 A · 汉语“算” [swan⁵¹]',
    labelB: '音 B · 英语“swan” [swɒn]',
    poseA: {
      TCX: -0.462, TCY: -1.65, TTX: 3.603, TTY: -1.068, TBX: 1.163, TBY: -0.584,
      TRX: -1.73, TRY: -3.35, LD: 0.626, LP: 0.545, JA: -3.868,
      VO: -0.058, HX: 0.627, HY: -5.177, JX: -0.09, VS: 0.62, TS1: 0.204, TS2: 0.112, TS3: 0.141,
      F0: 168.6, PR: 1172.3, XB: 0.045, XT: 0.043, CA: 0.019, LAG: 1.27, RA: 0.88, PS: 0.02, FL: 8.3, SHIM: 2.5,
    },
    poseB: {
      TCX: -0.8, TCY: -2.111, TTX: 3.234, TTY: -1.239, TBX: 1.36, TBY: -1.737,
      TRX: -2.388, TRY: -3.653, LD: 1.09, LP: 0.241, JA: -5.273,
      VO: -0.048, HX: 0.506, HY: -4.624, JX: -0.125, VS: 0.674, TS1: 0.181, TS2: 0.116, TS3: 0.086,
      F0: 128.9, PR: 1270.5, XB: 0.044, XT: 0.039, CA: 0.021, LAG: 1.39, RA: 0.83, PS: 0.02, FL: 7.7, SHIM: 3.8,
    },
    tip: '同步试听两段发音，或拖动发音进度，查看重叠轮廓的唇舌差异。',
  },
  {
    id: 'phonation',
    chip: '常态 vs 气声/嘎裂',
    domainLabel: '发声态对比',
    word: '常态 [a]',
    ipa: '[a]',
    ipaA: '[a]',
    ipaB: '[a̤]',
    question: '在相同口腔构型下对比常态浊声 [a]、气声 [a̤] 与嘎裂 [a̰]',
    labelA: '音 A · 常态浊声 [a]',
    labelB: '音 B · 气声 [a̤]',
    poseA: PHONATION_MODAL_POSE,
    poseB: PHONATION_BREATHY_POSE,
    tip: '切换对比或调整下方的腭咽鼻腔耦合滑杆，观察发声态与共鸣特征变化。',
  },
];

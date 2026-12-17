import type { TractPoseExtras, ArticulatoryPose as ExplorePose } from '@/data/ptb-ipa-presets';
import { t } from '@/i18n';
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
  get swan(): readonly string[] {
    return [t('explore.sample.case.swan.note1'), t('explore.sample.case.swan.note2')];
  },
  get phonation(): readonly string[] {
    return [t('explore.sample.case.phonation.note1')];
  },
};

export const EXPLORE_CASES: ExploreCase[] = [
  {
    id: 'swan',
    get chip() { return t('explore.sample.case.swan.chip'); },
    get domainLabel() { return t('explore.sample.case.swan.domainLabel'); },
    get word() { return t('explore.sample.case.swan.word'); },
    ipa: '[swan⁵¹]',
    ipaA: '[swan⁵¹]',
    ipaB: '[swɒn]',
    get question() { return t('explore.sample.case.swan.question'); },
    get labelA() { return t('explore.sample.case.swan.labelA'); },
    get labelB() { return t('explore.sample.case.swan.labelB'); },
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
    get tip() { return t('explore.sample.case.swan.tip'); },
  },
  {
    id: 'phonation',
    get chip() { return t('explore.sample.case.phonation.chip'); },
    get domainLabel() { return t('explore.sample.case.phonation.domainLabel'); },
    get word() { return t('explore.sample.case.phonation.word'); },
    ipa: '[a]',
    ipaA: '[a]',
    ipaB: '[a̤]',
    get question() { return t('explore.sample.case.phonation.question'); },
    get labelA() { return t('explore.sample.case.phonation.labelA'); },
    get labelB() { return t('explore.sample.case.phonation.labelB'); },
    poseA: PHONATION_MODAL_POSE,
    poseB: PHONATION_BREATHY_POSE,
    get tip() { return t('explore.sample.case.phonation.tip'); },
  },
];

/**
 * Canonical VoxFigura M33 14-dim phonation control contract & helpers for Voice Mixer.
 *
 * Vector order strictly matches backend `engine/m33_onnx_runtime.py`:
 *   [PR(Pa), XB(cm), XT(cm), CA(cm²), LAG(rad), RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%), LH(cm)]
 */

export type M33SourceGroupId = 'drive' | 'geometry' | 'vibration' | 'perturbation';

export interface M33Source14Spec {
  readonly index: number;
  readonly key: string;
  readonly label_zh: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly neutral: number;
  readonly step: number;
  readonly decimals: number;
  readonly group: M33SourceGroupId;
  readonly group_label: string;
  readonly hint: string;
}

export interface M33SourceGroupMeta {
  readonly id: M33SourceGroupId;
  readonly label: string;
  readonly desc: string;
  readonly indices: readonly number[];
}

export const M33_SOURCE14_SPECS: readonly M33Source14Spec[] = [
  {
    index: 0,
    key: 'PR',
    label_zh: '声门下压',
    unit: 'Pa',
    min: 0,
    max: 1600,
    neutral: 800,
    step: 10,
    decimals: 0,
    group: 'drive',
    group_label: '驱动与喉位',
    hint: '肺部推动声带振动或产噪的气压（Pa）；越高越响亮紧实，过低趋于轻声或停振',
  },
  {
    index: 1,
    key: 'XB',
    label_zh: '声带下缘位移',
    unit: 'cm',
    min: -0.05,
    max: 0.3,
    neutral: 0.05,
    step: 0.002,
    decimals: 3,
    group: 'geometry',
    group_label: '声门几何与闭合',
    hint: '声带下缘静止开合度（cm）；负值内收挤压（紧声），增大张开漏气（气声/清化）',
  },
  {
    index: 2,
    key: 'XT',
    label_zh: '声带上缘位移',
    unit: 'cm',
    min: -0.05,
    max: 0.3,
    neutral: 0.05,
    step: 0.002,
    decimals: 3,
    group: 'geometry',
    group_label: '声门几何与闭合',
    hint: '声带上缘静止开合度（cm）；与下缘差值决定声门收敛角与闭合锐度',
  },
  {
    index: 3,
    key: 'CA',
    label_zh: '后声门裂面积',
    unit: 'cm²',
    min: -0.25,
    max: 0.25,
    neutral: 0.02,
    step: 0.005,
    decimals: 3,
    group: 'geometry',
    group_label: '声门几何与闭合',
    hint: '杓状软骨间后部裂隙面积（cm²）；增大产生持续后部漏气（气声/耳语声）',
  },
  {
    index: 4,
    key: 'LAG',
    label_zh: '上下缘相位滞后',
    unit: 'rad',
    min: 0,
    max: 3.1415,
    neutral: 1.222,
    step: 0.02,
    decimals: 2,
    group: 'geometry',
    group_label: '声门几何与闭合',
    hint: '声带黏膜波下缘领先上缘的相位差（rad）；假声较低，厚重胸声或嘎裂声较高',
  },
  {
    index: 5,
    key: 'RA',
    label_zh: '周期振动振幅',
    unit: '',
    min: -1,
    max: 1,
    neutral: 1,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    group_label: '周期振动与声区',
    hint: '声带周期振动相对振幅；1 为充分浊音，0 或负值关闭周期振动（耳语/清化）',
  },
  {
    index: 6,
    key: 'FL',
    label_zh: '低频自然微颤',
    unit: '%',
    min: 0,
    max: 100,
    neutral: 20,
    step: 1,
    decimals: 0,
    group: 'perturbation',
    group_label: '噪声与不规则微扰',
    hint: '基频慢速自然微颤（Flutter，%）；适度增自然度，过高呈颤抖感',
  },
  {
    index: 7,
    key: 'DP',
    label_zh: '周期倍增',
    unit: '',
    min: 0,
    max: 1,
    neutral: 0,
    step: 0.01,
    decimals: 2,
    group: 'perturbation',
    group_label: '噪声与不规则微扰',
    hint: '奇偶周期交替振幅（周期倍增 / 0.5× 次谐波），决定真嘎裂声质感',
  },
  {
    index: 8,
    key: 'SKEW',
    label_zh: '声门闭合偏度',
    unit: '',
    min: -0.5,
    max: 0.5,
    neutral: 0.15,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    group_label: '周期振动与声区',
    hint: '声门气流脉冲倾斜偏度；正值闭合更陡峭明亮，负值更柔和暗沉',
  },
  {
    index: 9,
    key: 'REG',
    label_zh: '发声声区',
    unit: '',
    min: 0,
    max: 1,
    neutral: 0.15,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    group_label: '周期振动与声区',
    hint: '声带有效振动厚度（0 为厚实胸声，1 为轻薄假声边缘振动）',
  },
  {
    index: 10,
    key: 'ASP_G',
    label_zh: '气声湍流噪声',
    unit: '',
    min: 0,
    max: 1,
    neutral: 0,
    step: 0.01,
    decimals: 2,
    group: 'perturbation',
    group_label: '噪声与不规则微扰',
    hint: '独立声门气声/耳语湍流噪声强度；增大后增强呼吸感与气擦感',
  },
  {
    index: 11,
    key: 'ASP_TILT',
    label_zh: '气声噪声频谱倾斜',
    unit: '',
    min: -1,
    max: 1,
    neutral: 0,
    step: 0.02,
    decimals: 2,
    group: 'perturbation',
    group_label: '噪声与不规则微扰',
    hint: '气声噪声频谱倾斜（负值低沉暗暖，正值明亮清脆；需配合气声噪声生效）',
  },
  {
    index: 12,
    key: 'SHIM',
    label_zh: '随机振幅微扰',
    unit: '%',
    min: 0,
    max: 100,
    neutral: 0,
    step: 1,
    decimals: 0,
    group: 'perturbation',
    group_label: '噪声与不规则微扰',
    hint: '逐周期独立随机振幅抖动（Shimmer，%）；带来非规律沙哑微粗糙感，与双脉冲正交',
  },
  {
    index: 13,
    key: 'LH',
    label_zh: '独立喉位高度',
    unit: 'cm',
    min: -1,
    max: 1,
    neutral: 0,
    step: 0.02,
    decimals: 2,
    group: 'drive',
    group_label: '驱动与喉位',
    hint: '独立喉头垂直高度偏移（cm）；正值抬喉变明亮，负值降喉变浑厚',
  },
] as const;

export const M33_SOURCE14_GROUPS: readonly M33SourceGroupMeta[] = [
  {
    id: 'drive',
    label: '驱动与喉位',
    desc: '声门下压与独立喉头高度',
    indices: [0, 13],
  },
  {
    id: 'geometry',
    label: '声门几何与闭合',
    desc: '声带上下缘开度、后裂隙与相位滞后',
    indices: [1, 2, 3, 4],
  },
  {
    id: 'vibration',
    label: '周期振动与声区',
    desc: '周期振幅、闭合偏度与声带厚薄',
    indices: [5, 8, 9],
  },
  {
    id: 'perturbation',
    label: '噪声与不规则微扰',
    desc: '气声湍流、双脉冲、振幅微扰与低频微颤',
    indices: [10, 11, 7, 12, 6],
  },
] as const;

export const M33_NEUTRAL_SOURCE14_PA: readonly number[] = M33_SOURCE14_SPECS.map((s) => s.neutral);

export function cloneSource14(vec: readonly number[] | undefined | null): number[] {
  if (!vec || vec.length !== 14) return [...M33_NEUTRAL_SOURCE14_PA];
  return vec.map((v, i) => (Number.isFinite(v) ? Number(v) : M33_SOURCE14_SPECS[i].neutral));
}

export function legacySource9PaToSource14Pa(src9Pa: readonly number[]): number[] {
  const [pr, xb, xt, ca, lag, ra, ps, fl, shim] = src9Pa;
  const skew = Math.max(-0.5, Math.min(0.5, ps * 0.35));
  const reg = Math.max(0, Math.min(1, lag < 0.9 ? 0.5 - 0.5 * ps : 0.05));
  const aspG = Math.max(0, Math.min(0.85, Math.max(0, (ca - 0.025) * 4)));
  return [pr, xb, xt, ca, lag, ra, fl, 0, skew, reg, aspG, 0, shim, 0];
}

export function areSource14Equal(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (!a || !b || a.length !== 14 || b.length !== 14) return false;
  for (let i = 0; i < 14; i++) {
    const tol = Math.max(1e-4, M33_SOURCE14_SPECS[i].step * 0.2);
    if (Math.abs(a[i] - b[i]) > tol) return false;
  }
  return true;
}

export function formatM33Value(value: number, spec: M33Source14Spec): string {
  if (!Number.isFinite(value)) return '—';
  const txt = value.toFixed(spec.decimals);
  return spec.key === 'LH' && value > 0 ? `+${txt}` : txt;
}

export interface FormattedSource14Spec {
  key: string;
  label: string;
  value: string;
  unit: string;
  group: M33SourceGroupId;
}

export function formatSource14Specs(source14Pa: readonly number[] | undefined): FormattedSource14Spec[] {
  if (!source14Pa || source14Pa.length !== 14) return [];
  return M33_SOURCE14_SPECS.map((spec) => ({
    key: spec.key,
    label: spec.label_zh,
    value: formatM33Value(source14Pa[spec.index], spec),
    unit: spec.unit,
    group: spec.group,
  }));
}

export function validateSource14Pa(values: readonly number[]): string | null {
  if (values.length !== 14) return '发声参数数组长度须为 14';
  for (const spec of M33_SOURCE14_SPECS) {
    const v = values[spec.index];
    if (!Number.isFinite(v) || v < spec.min - 1e-6 || v > spec.max + 1e-6) {
      return `${spec.label_zh} (${spec.key}) 须在 ${spec.min} 至 ${spec.max}${spec.unit ? ` ${spec.unit}` : ''} 之间`;
    }
  }
  return null;
}

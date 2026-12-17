/**
 * Canonical VoxFigura M33 14-dim phonation control contract & helpers for Voice Mixer.
 *
 * Vector order strictly matches backend `engine/m33_onnx_runtime.py`:
 *   [PR(Pa), XB(cm), XT(cm), CA(cm²), LAG(rad), RA, FL(%), DP, SKEW, REG, ASP_G, ASP_TILT, SHIM(%), LH(cm)]
 */

import { t } from '@/i18n';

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
    get label_zh() { return t('research.mixer.m33.PR.label'); },
    unit: 'Pa',
    min: 0,
    max: 1600,
    neutral: 800,
    step: 10,
    decimals: 0,
    group: 'drive',
    get group_label() { return t('research.mixer.m33.group.drive.label'); },
    get hint() { return t('research.mixer.m33.PR.hint'); },
  },
  {
    index: 1,
    key: 'XB',
    get label_zh() { return t('research.mixer.m33.XB.label'); },
    unit: 'cm',
    min: -0.05,
    max: 0.3,
    neutral: 0.05,
    step: 0.002,
    decimals: 3,
    group: 'geometry',
    get group_label() { return t('research.mixer.m33.group.geometry.label'); },
    get hint() { return t('research.mixer.m33.XB.hint'); },
  },
  {
    index: 2,
    key: 'XT',
    get label_zh() { return t('research.mixer.m33.XT.label'); },
    unit: 'cm',
    min: -0.05,
    max: 0.3,
    neutral: 0.05,
    step: 0.002,
    decimals: 3,
    group: 'geometry',
    get group_label() { return t('research.mixer.m33.group.geometry.label'); },
    get hint() { return t('research.mixer.m33.XT.hint'); },
  },
  {
    index: 3,
    key: 'CA',
    get label_zh() { return t('research.mixer.m33.CA.label'); },
    unit: 'cm²',
    min: -0.25,
    max: 0.25,
    neutral: 0.02,
    step: 0.005,
    decimals: 3,
    group: 'geometry',
    get group_label() { return t('research.mixer.m33.group.geometry.label'); },
    get hint() { return t('research.mixer.m33.CA.hint'); },
  },
  {
    index: 4,
    key: 'LAG',
    get label_zh() { return t('research.mixer.m33.LAG.label'); },
    unit: 'rad',
    min: 0,
    max: 3.1415,
    neutral: 1.222,
    step: 0.02,
    decimals: 2,
    group: 'geometry',
    get group_label() { return t('research.mixer.m33.group.geometry.label'); },
    get hint() { return t('research.mixer.m33.LAG.hint'); },
  },
  {
    index: 5,
    key: 'RA',
    get label_zh() { return t('research.mixer.m33.RA.label'); },
    unit: '',
    min: -1,
    max: 1,
    neutral: 1,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    get group_label() { return t('research.mixer.m33.group.vibration.label'); },
    get hint() { return t('research.mixer.m33.RA.hint'); },
  },
  {
    index: 6,
    key: 'FL',
    get label_zh() { return t('research.mixer.m33.FL.label'); },
    unit: '%',
    min: 0,
    max: 100,
    neutral: 20,
    step: 1,
    decimals: 0,
    group: 'perturbation',
    get group_label() { return t('research.mixer.m33.group.perturbation.label'); },
    get hint() { return t('research.mixer.m33.FL.hint'); },
  },
  {
    index: 7,
    key: 'DP',
    get label_zh() { return t('research.mixer.m33.DP.label'); },
    unit: '',
    min: 0,
    max: 1,
    neutral: 0,
    step: 0.01,
    decimals: 2,
    group: 'perturbation',
    get group_label() { return t('research.mixer.m33.group.perturbation.label'); },
    get hint() { return t('research.mixer.m33.DP.hint'); },
  },
  {
    index: 8,
    key: 'SKEW',
    get label_zh() { return t('research.mixer.m33.SKEW.label'); },
    unit: '',
    min: -0.5,
    max: 0.5,
    neutral: 0.15,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    get group_label() { return t('research.mixer.m33.group.vibration.label'); },
    get hint() { return t('research.mixer.m33.SKEW.hint'); },
  },
  {
    index: 9,
    key: 'REG',
    get label_zh() { return t('research.mixer.m33.REG.label'); },
    unit: '',
    min: 0,
    max: 1,
    neutral: 0.15,
    step: 0.01,
    decimals: 2,
    group: 'vibration',
    get group_label() { return t('research.mixer.m33.group.vibration.label'); },
    get hint() { return t('research.mixer.m33.REG.hint'); },
  },
  {
    index: 10,
    key: 'ASP_G',
    get label_zh() { return t('research.mixer.m33.ASP_G.label'); },
    unit: '',
    min: 0,
    max: 1,
    neutral: 0,
    step: 0.01,
    decimals: 2,
    group: 'perturbation',
    get group_label() { return t('research.mixer.m33.group.perturbation.label'); },
    get hint() { return t('research.mixer.m33.ASP_G.hint'); },
  },
  {
    index: 11,
    key: 'ASP_TILT',
    get label_zh() { return t('research.mixer.m33.ASP_TILT.label'); },
    unit: '',
    min: -1,
    max: 1,
    neutral: 0,
    step: 0.02,
    decimals: 2,
    group: 'perturbation',
    get group_label() { return t('research.mixer.m33.group.perturbation.label'); },
    get hint() { return t('research.mixer.m33.ASP_TILT.hint'); },
  },
  {
    index: 12,
    key: 'SHIM',
    get label_zh() { return t('research.mixer.m33.SHIM.label'); },
    unit: '%',
    min: 0,
    max: 100,
    neutral: 0,
    step: 1,
    decimals: 0,
    group: 'perturbation',
    get group_label() { return t('research.mixer.m33.group.perturbation.label'); },
    get hint() { return t('research.mixer.m33.SHIM.hint'); },
  },
  {
    index: 13,
    key: 'LH',
    get label_zh() { return t('research.mixer.m33.LH.label'); },
    unit: 'cm',
    min: -1,
    max: 1,
    neutral: 0,
    step: 0.02,
    decimals: 2,
    group: 'drive',
    get group_label() { return t('research.mixer.m33.group.drive.label'); },
    get hint() { return t('research.mixer.m33.LH.hint'); },
  },
] as const;

export const M33_SOURCE14_GROUPS: readonly M33SourceGroupMeta[] = [
  {
    id: 'drive',
    get label() { return t('research.mixer.m33.group.drive.label'); },
    get desc() { return t('research.mixer.m33.group.drive.desc'); },
    indices: [0, 13],
  },
  {
    id: 'geometry',
    get label() { return t('research.mixer.m33.group.geometry.label'); },
    get desc() { return t('research.mixer.m33.group.geometry.desc'); },
    indices: [1, 2, 3, 4],
  },
  {
    id: 'vibration',
    get label() { return t('research.mixer.m33.group.vibration.label'); },
    get desc() { return t('research.mixer.m33.group.vibration.desc'); },
    indices: [5, 8, 9],
  },
  {
    id: 'perturbation',
    get label() { return t('research.mixer.m33.group.perturbation.label'); },
    get desc() { return t('research.mixer.m33.group.perturbation.desc'); },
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
  if (values.length !== 14) return t('research.mixer.m33.err.len');
  for (const spec of M33_SOURCE14_SPECS) {
    const v = values[spec.index];
    if (!Number.isFinite(v) || v < spec.min - 1e-6 || v > spec.max + 1e-6) {
      return t('research.mixer.m33.err.range', {
        label: spec.label_zh,
        key: spec.key,
        min: spec.min,
        max: spec.max,
        unit: spec.unit ? ` ${spec.unit}` : '',
      });
    }
  }
  return null;
}

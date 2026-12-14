import { TRACT_PARAM_LIMITS } from '@vocalcut/core';

export const TRACT_NAMES = [
  'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO', 'TCX', 'TCY',
  'TTX', 'TTY', 'TBX', 'TBY', 'TRX', 'TRY', 'TS1', 'TS2', 'TS3',
] as const;
export const M27_TRACT_INDICES = TRACT_NAMES.map((_, index) => index).filter((index) => index !== 14 && index !== 15);
const GLOTTIS_LIMITS = [
  [-0.05, 0.30], [-0.05, 0.30], [-0.25, 0.25], [0, 3.1415], [-1, 1], [-1, 1], [0, 100], [0, 100],
] as const;
// Same JD2 values as the engine M27 contract, with subglottal pressure kept in Pa.
export const M27_LIMITS = [
  ...M27_TRACT_INDICES.map((i) => TRACT_PARAM_LIMITS[TRACT_NAMES[i]]), [40, 600], [0, 1600], ...GLOTTIS_LIMITS,
] as const;
export const M27_WIDTH = 27;
export const M27_REST_PA = Float32Array.of(
  0.2826, -4.875404, -0.0711, -4.032121, 0.204001, 0.229023, 0.5615, -0.1,
  0.076805, -2.158131, 4.170966, -0.291514, 2.079013, -0.776175, 0.1763, 0.1265, 0.0314,
  130, 0, 0, 0, 0.12, 0, 0, 0, 0, 0,
);

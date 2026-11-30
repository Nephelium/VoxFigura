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

export function normalizedBrowserM27(rows: readonly ArrayLike<number>[]): Float32Array {
  const values = new Float32Array(rows.length * M27_WIDTH);
  rows.forEach((row, i) => {
    for (let j = 0; j < M27_WIDTH; j++) {
      const value = row[j];
      const [low, high] = M27_LIMITS[j];
      values[i * M27_WIDTH + j] = j === 17
        ? 2 * (Math.log(Math.max(0.001, value)) - Math.log(40)) / Math.log(15) - 1
        : 2 * (Math.max(low, Math.min(high, value)) - low) / (high - low) - 1;
    }
  });
  return values;
}

export function denormalizedBrowserM27(normalized: ArrayLike<number>): number[] {
  return M27_LIMITS.map(([low, high], i) => i === 17
    ? 40 * 15 ** ((Math.max(-10, Math.min(10, normalized[i])) + 1) / 2)
    : (Math.max(-1, Math.min(1, normalized[i])) + 1) * (high - low) / 2 + low);
}

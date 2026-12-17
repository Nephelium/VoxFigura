import { defaultVtlTransport, type M27TrajectoryAnim, type VtlBatchContourItem, type VtlBatchContoursResponse } from '@vocalcut/model-adapters';
import { M27_TRACT_INDICES } from '@/data/browser-m27';
import { t } from '@/i18n';

interface ContoursWithTongueRibs extends VtlBatchContoursResponse {
  items: (VtlBatchContourItem & { srib: number; brib: number; frib: number })[];
}

export interface BrowserM27AnimOptions {
  m33Rows?: readonly (readonly number[])[];
  m33Voiced?: readonly number[];
}

export async function browserM27Animation(
  rows: number[][],
  signal?: AbortSignal,
  options?: BrowserM27AnimOptions,
): Promise<M27TrajectoryAnim> {
  const frames: M27TrajectoryAnim['frames'] = [];
  const selectedIndices: number[] = [];
  for (let index = 0; index < rows.length; index += 2) selectedIndices.push(index);
  const useM33Tract = Boolean(options?.m33Rows && options.m33Rows.length === rows.length);
  const useM33Voiced = Boolean(options?.m33Voiced && options.m33Voiced.length === rows.length);
  let shapes: Pick<VtlBatchContoursResponse, 'parts' | 'part_sizes'> | undefined;
  for (let offset = 0; offset < selectedIndices.length; offset += 64) {
    signal?.throwIfAborted();
    const batchIndices = selectedIndices.slice(offset, offset + 64);
    const poses = batchIndices.map((rowIndex) => {
      if (useM33Tract) {
        const m33 = options!.m33Rows![rowIndex];
        return [
          m33[0], m33[1], m33[2], m33[3], m33[4], m33[5], m33[6], m33[7],
          m33[8], m33[9], m33[10], m33[11], m33[12], m33[13],
          m33[17], m33[18], m33[14], m33[15], m33[16],
        ];
      }
      const row = rows[rowIndex];
      const pose = Array<number>(19).fill(0);
      M27_TRACT_INDICES.forEach((parameter, column) => { pose[parameter] = row[column]; });
      return pose;
    });
    const result = await defaultVtlTransport.requestBatchContours<ContoursWithTongueRibs>(
      { speaker: 'JD2', poses, with_resonances: false }, { signal },
    );
    if (!result.ok) throw new Error(result.error.hint);
    const { items, part_sizes, parts } = result.value;
    if (items.length !== batchIndices.length) throw new Error(t('research.recon.web.errVtlFrameCount'));
    shapes ??= { parts, part_sizes };
    for (let i = 0; i < items.length; i++) {
      const { pts, nasal, lm, srib, brib, frib } = items[i];
      const rowIndex = batchIndices[i];
      const row = rows[rowIndex];
      const isVoiced = useM33Voiced
        ? options!.m33Voiced![rowIndex] > 0.35 && row[18] > 80
        : row[18] > 150 && row[23] > 0.12;
      frames.push({
        t: (offset + i) * 0.04, pts, nasal, lm, srib, brib, frib,
        ja: row[3], jx: row[2], lp: row[4], ld: row[5], vo: row[7],
        f0: row[17], pr_pa: row[18], xb: row[19], xt: row[20], ca: row[21], lag: row[22],
        ra: row[23], ps: row[24], fl: row[25], shim: row[26], voiced: Number(isVoiced),
      });
    }
  }
  if (!shapes) throw new Error(t('research.recon.web.errNoFrames'));
  return {
    schema: 'm27_anim_v3', fps: 25, duration_sec: rows.length * 0.02,
    frame_count: frames.length, bounds: { xmin: -4.6, xmax: 8.2, ymin: -8.4, ymax: 2.4 },
    ...shapes, frames,
  };
}

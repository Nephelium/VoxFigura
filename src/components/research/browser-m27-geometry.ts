import { defaultVtlTransport, type M27TrajectoryAnim, type VtlBatchContourItem, type VtlBatchContoursResponse } from '@vocalcut/model-adapters';
import { M27_TRACT_INDICES } from '@/data/browser-m27';

interface ContoursWithTongueRibs extends VtlBatchContoursResponse {
  items: (VtlBatchContourItem & { srib: number; brib: number; frib: number })[];
}

export async function browserM27Animation(rows: number[][], signal?: AbortSignal): Promise<M27TrajectoryAnim> {
  const frames: M27TrajectoryAnim['frames'] = [];
  const selected = rows.filter((_, index) => index % 2 === 0);
  let shapes: Pick<VtlBatchContoursResponse, 'parts' | 'part_sizes'> | undefined;
  for (let offset = 0; offset < selected.length; offset += 64) {
    signal?.throwIfAborted();
    const batch = selected.slice(offset, offset + 64);
    const poses = batch.map((row) => {
      const pose = Array<number>(19).fill(0);
      M27_TRACT_INDICES.forEach((parameter, column) => { pose[parameter] = row[column]; });
      return pose;
    });
    const result = await defaultVtlTransport.requestBatchContours<ContoursWithTongueRibs>(
      { speaker: 'JD2', poses, with_resonances: false }, { signal },
    );
    if (!result.ok) throw new Error(result.error.hint);
    const { items, part_sizes, parts } = result.value;
    if (items.length !== batch.length) throw new Error('浏览器 VTL 返回的声道轮廓帧数不一致');
    shapes ??= { parts, part_sizes };
    for (let i = 0; i < items.length; i++) {
      const { pts, nasal, lm, srib, brib, frib } = items[i];
      const row = batch[i];
      frames.push({
        t: (offset + i) * 0.04, pts, nasal, lm, srib, brib, frib,
        ja: row[3], jx: row[2], lp: row[4], ld: row[5], vo: row[7],
        f0: row[17], pr_pa: row[18], xb: row[19], xt: row[20], ca: row[21], lag: row[22],
        ra: row[23], ps: row[24], fl: row[25], shim: row[26], voiced: Number(row[18] > 150 && row[23] > 0.12),
      });
    }
  }
  if (!shapes) throw new Error('声道轨迹没有可显示的帧');
  return {
    schema: 'm27_anim_v3', fps: 25, duration_sec: rows.length * 0.02,
    frame_count: frames.length, bounds: { xmin: -4.6, xmax: 8.2, ymin: -8.4, ymax: 2.4 },
    ...shapes, frames,
  };
}

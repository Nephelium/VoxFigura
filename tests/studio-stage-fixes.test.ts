import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE_HZ, type VcProject } from '@vocalcut/core';
import { createInitialProject, useWorkbenchStore } from '@/stores/workbench';
import { detectMoveCollision, findMagneticSnap, placementCollision } from '@/components/studio/nle-edit';
import {
  baseTransformKeyForLane,
  computeNleCanvasWidth,
  hasSavedTimeline,
  pickTransferVocalTrack,
  prepareTransferBaseTimeline,
  readTimeline,
  readVisualLaneHidden,
  removeVisualLaneFromProject,
  resolveInitialSubtitleVisibility,
  stageAudioSettings,
  stageAudioTrackKeys,
  stageLayer,
  stageVisualLaneCount,
  timelineKeys,
  transformKeyForLane,
  visualLaneHiddenKeys,
  type NleClip,
} from '@/components/studio/nle-timeline';
import { placeVisualCompanionsInProject, voiceCompanionClips } from '@/components/studio/stage-voice-clips';
import { getCachedDownloadDirectory, preloadDownloadDirectory, resetDownloadDirectoryCache } from '@/components/modals/download';
import { defaultVtlTransport } from '@vocalcut/model-adapters';
import { prefetchStageExportPoses } from '@/components/studio/stage-tract-renderer';
import { clearVtlPoseClientCache, resolveVtlPose } from '@/data/vtl-pose-client';
import {
  DEFAULT_SUBTITLE_CAPTION_FX,
  DEFAULT_TRANSFORMS,
  baseLayerTransform,
  hasLaneTransformOverride,
  readSubtitleCaptionFx,
  resolveMultiTractPlacement,
  subtitleCaptionFxKeys,
  transformAt,
  visualLimit,
} from '@/components/studio/stage-scene';
import { DEFAULT_STAGE_CINEMA, readStageCinemaConfig, stageCinemaKeys } from '@/components/studio/stage-fx';
import { resolveExportAudioBuffer, resolveWavExportReadiness } from '@/components/modals/export-wav';
import { drawStageCaption } from '@/components/studio/stage-caption';
import { computeFiguraTitleBounds } from '@/components/studio/stage-figura';
import { renderWithCanvasTransition } from '@/components/studio/stage-transitions';
import { holdSessionMedia, pruneSessionMedia, sessionMedia } from '@/components/studio/studio-media';
import { stageAudioIssues, stageAudioLimit } from '@/components/studio/stage-audio';
import { audioBufferFile, audioBufferFileAsync, sendWorkspaceAudio, takeWorkspaceAudio, workspaceTransferVersion } from '@/data/workspace-transfer';
import { placeMedia } from '@/components/ai/project-tools';

function makeClip(id: string, track: NleClip['track'], startSmp: number, endSmp: number, extra: Partial<NleClip> = {}): NleClip {
  return { id, track, label: id, startSmp, endSmp, sourceStartSmp: 0, ...extra };
}

describe('Studio stage audit fixes & upgrades', () => {
  it('unifies createInitialProject default V1/V2 transforms with DEFAULT_TRANSFORMS without stray t=0 keyframes', () => {
    const project = createInitialProject();
    const v1 = stageLayer(project, 'v1')!;
    const v2 = stageLayer(project, 'v2')!;
    expect(v1.keys?.transform ?? []).toHaveLength(0);
    expect(v2.keys?.transform ?? []).toHaveLength(0);
    expect(baseLayerTransform(v1, 'v1')).toEqual(DEFAULT_TRANSFORMS.v1);
    expect(baseLayerTransform(v2, 'v2')).toEqual(DEFAULT_TRANSFORMS.v2);
  });

  it('validates subtitle.style hex colors and rejects malformed values', () => {
    const store = useWorkbenchStore();
    const okRes = store.executeCommand({
      type: 'subtitle.style',
      payload: { text_color: '#f8fafc', highlight_color: '#5eead4' },
    });
    expect(okRes.ok).toBe(true);
    const v3 = stageLayer(store.project.value, 'v3');
    expect(v3?.style?.text_color).toBe('#f8fafc');
    expect(v3?.style?.highlight_color).toBe('#5eead4');

    const badRes = store.executeCommand({
      type: 'subtitle.style',
      payload: { text_color: 'not-a-hex' },
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.error?.code).toBe('validation_error');
  });

  it('pools large nle_meta motion payloads across undo/redo without data loss and exports standard JSON', () => {
    const store = useWorkbenchStore();
    const initial = createInitialProject();
    store.executeCommand({ type: 'project.replace', payload: { project: initial } });

    const heavyFrames = Array.from({ length: 180 }, (_, idx) => ({
      u: idx / 179,
      params: Array.from({ length: 19 }, (_, p) => Number(((idx * 0.01 + p * 0.1) % 2).toFixed(3))),
    }));
    const heavyRows = Array.from({ length: 120 }, () => Array.from({ length: 27 }, () => 1.25));
    const v1Clip = makeClip('v1_heavy', 'v1', 0, SAMPLE_RATE_HZ * 2, {
      poseFrames: heavyFrames,
      m27RowsPa: heavyRows,
    });
    const v0 = stageLayer(store.project.value, 'v0')!;

    const exec = store.executeCommand({
      type: 'visual.set_keys',
      label: '写入大型声道轨迹',
      payload: { layer_id: v0.id, keys: { nle_meta: timelineKeys([v1Clip]) } },
    });
    expect(exec.ok).toBe(true);

    // Push a second edit so the heavy state enters undoStack
    store.executeCommand({
      type: 'visual.set_keys',
      label: '移动片段',
      payload: { layer_id: v0.id, keys: { nle_meta: timelineKeys([{ ...v1Clip, startSmp: 4800, endSmp: SAMPLE_RATE_HZ * 2 + 4800 }]) } },
    });

    // Undo and redo must faithfully hydrate poseFrames & m27RowsPa
    store.undo();
    const afterUndo = readTimeline(store.project.value, store.activeClipId.value);
    expect(afterUndo).toHaveLength(1);
    expect(afterUndo[0].startSmp).toBe(0);
    expect(afterUndo[0].poseFrames).toHaveLength(180);
    expect(afterUndo[0].m27RowsPa).toHaveLength(120);

    store.redo();
    const afterRedo = readTimeline(store.project.value, store.activeClipId.value);
    expect(afterRedo[0].startSmp).toBe(4800);
    expect(afterRedo[0].poseFrames).toHaveLength(180);

    // Exported project JSON must contain full inline frames with zero internal pool pointers
    const exportedRaw = store.exportProjectJson();
    expect(exportedRaw).not.toContain('__vc_nle_blob_ref__');
    const parsed = JSON.parse(exportedRaw) as VcProject;
    const exportedTimeline = readTimeline(parsed, parsed.clip_order[0]);
    expect(exportedTimeline[0].poseFrames).toHaveLength(180);
  });

  it('supports magnetic snapping to playhead and cross-track clip edges, plus free drag over neighbors', () => {
    const a1 = makeClip('a1_1', 'a1', 0, 48000);
    const a2 = makeClip('a2_1', 'a2', 48000, 96000);
    const v2 = makeClip('v2_1', 'v2', 120000, 144000);

    // Leading edge snaps to playhead
    const snapPlayhead = findMagneticSnap(71500, 24000, 72000, [a1, a2, v2], 1200);
    expect(snapPlayhead).toEqual({ snappedSmp: 72000, guideSmp: 72000 });

    // Trailing edge snaps to v2 start (120000 - 24000 = 96000)
    const snapTrail = findMagneticSnap(95400, 24000, 10000, [a1, v2], 1000);
    expect(snapTrail).toEqual({ snappedSmp: 96000, guideSmp: 120000 });

    // Out of threshold does not snap
    const noSnap = findMagneticSnap(30000, 10000, 1000, [a1], 500);
    expect(noSnap).toEqual({ snappedSmp: 30000, guideSmp: null });

    // Free drag over a neighbor clip into an open slot after it succeeds; landing on it detects collision
    const c1 = makeClip('c1', 'a1', 0, 24000);
    const neighbor = makeClip('c2', 'a1', 30000, 54000);
    expect(detectMoveCollision([c1], [neighbor], 40000)).toEqual(neighbor);
    expect(detectMoveCollision([c1], [neighbor], 60000)).toBeUndefined();
    // Moving across tracks (a1 -> a3) clears same-track collision
    expect(detectMoveCollision([c1], [neighbor], 40000, { track: 'a3' })).toBeUndefined();
  });

  it('manages visual sub-lanes: independent visibility, per-lane transforms, and lane deletion remapping', () => {
    const project = createInitialProject();
    const v2 = stageLayer(project, 'v2')!;
    v2.keys = {
      ...(v2.keys ?? {}),
      nle_lanes: [{ t_smp: 0, frame: '3' }],
      nle_hidden_lanes: visualLaneHiddenKeys([2]),
      [baseTransformKeyForLane(1)]: [{ t_smp: 0, x: 25, y: 30, scale: 0.8, opacity: 0.9 }],
      [transformKeyForLane(2)]: [{ t_smp: 0, x: 75, y: 40, scale: 1.2, opacity: 1 }],
    };

    expect(hasLaneTransformOverride(v2, 1)).toBe(true);
    expect(transformAt(v2, 'v2', 0, 1)).toMatchObject({ x: 25, y: 30, scale: 0.8 });
    expect(transformAt(v2, 'v2', 0, 2)).toMatchObject({ x: 75, y: 40, scale: 1.2 });
    expect(readVisualLaneHidden(v2).has(2)).toBe(true);

    const clips: NleClip[] = [
      makeClip('l0', 'v2', 0, 48000),
      makeClip('l1', 'v2', 0, 48000, { visualLane: 1 }),
      makeClip('l2', 'v2', 0, 48000, { visualLane: 2 }),
    ];
    const removed = removeVisualLaneFromProject(project, clips, 'v2', 1);
    expect(removed).not.toBeNull();
    expect(removed!.removedCount).toBe(1);
    expect(removed!.nextClips.map(c => [c.id, c.visualLane ?? 0])).toEqual([['l0', 0], ['l2', 1]]);
    // Old lane 2 hidden flag & transform shifted cleanly down to lane 1
    expect(readVisualLaneHidden(v2).has(1)).toBe(true);
    expect(readVisualLaneHidden(v2).has(2)).toBe(false);
    expect(transformAt(v2, 'v2', 0, 1)).toMatchObject({ x: 75, y: 40, scale: 1.2 });
  });

  it('serializes subtitle caption_fx with stroke/shadow/customColors and renders stroke cleanly', () => {
    const project = createInitialProject();
    const v3 = stageLayer(project, 'v3')!;
    expect(readSubtitleCaptionFx(v3)).toEqual(DEFAULT_SUBTITLE_CAPTION_FX);

    const custom = {
      karaokeFill: true,
      strokeEnabled: true,
      strokeColor: '#112233',
      shadowEnabled: false,
      customColors: true,
    };
    v3.keys = { ...(v3.keys ?? {}), caption_fx: subtitleCaptionFxKeys(custom) };
    expect(readSubtitleCaptionFx(v3)).toEqual(custom);

    const strokeText = vi.fn();
    const fillText = vi.fn();
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      getTransform: () => ({
        a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
        transformPoint: (pt: { x: number; y: number }) => ({ x: pt.x, y: pt.y }),
      }),
      measureText: (t: string) => ({
        width: t.length * 20,
        actualBoundingBoxAscent: 24,
        actualBoundingBoxDescent: 6,
      }),
      canvas: { width: 1280, height: 720 },
      strokeText,
      fillText,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetY: 0,
    } as unknown as CanvasRenderingContext2D;

    vi.stubGlobal('DOMPoint', class {
      x: number;
      y: number;
      constructor(x = 0, y = 0) { this.x = x; this.y = y; }
      matrixTransform() { return { x: this.x, y: this.y }; }
    });
    try {
      const bounds = drawStageCaption(
        fakeCtx,
        [{ key: 'tok_0', text: '声', ipa: 'ʂəŋ', visible: true, color: '#f8fafc', progress: 0.5 }],
        v3.style,
        34,
        640,
        600,
        { strokeColor: '#112233', strokeWidth: 4 },
      );
      expect(bounds).not.toBeNull();
      expect(strokeText).toHaveBeenCalled();
      expect(fillText).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('allows linked V0 video clips in visualLimit (unified single-canvas export) and blocks unlinked ones', () => {
    const project = createInitialProject();
    project.assets.vid1 = { id: 'vid1', kind: 'video', path: 'bg.mp4', sha256: 'a'.repeat(64), duration_smp: 96000 };
    project.asset_order.push('vid1');
    const v0Clip = makeClip('v0_vid', 'v0', 0, 96000, { assetId: 'vid1' });

    // Unlinked video (no blob URL in sessionMedia) is flagged
    expect(visualLimit(project, [v0Clip])).toContain('重新关联背景视频');

    // Linked video passes visualLimit so V0 composites in single canvas
    sessionMedia.set('vid1', { url: 'blob:mock-v0-video' });
    try {
      expect(visualLimit(project, [v0Clip])).toBe('');
    } finally {
      sessionMedia.delete('vid1');
    }
  });

  it('invokes drawContent only once during glitch-displace transitions to avoid duplicate hitboxes', () => {
    const drawContent = vi.fn();
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      globalAlpha: 1,
      canvas: { width: 640, height: 360 },
    } as unknown as CanvasRenderingContext2D;
    // In happy-dom / node without 2D offscreen canvas support, fallback still calls drawContent once
    renderWithCanvasTransition(ctx, 640, 360, { type: 'glitch-displace', progress: 0.4, direction: 'in' }, drawContent);
    expect(drawContent).toHaveBeenCalledTimes(1);
  });

  it('bumps workspaceTransferVersion when sending studio audio for same-page reactivity', () => {
    const before = workspaceTransferVersion.value;
    sendWorkspaceAudio('studio', {
      file: new File([new Uint8Array([1, 2, 3])], 'test.wav', { type: 'audio/wav' }),
      label: '测试音频',
    });
    expect(workspaceTransferVersion.value).toBe(before + 1);
    expect(takeWorkspaceAudio('studio')?.label).toBe('测试音频');
  });

  it('AI placeMedia falls back to an existing vocal track when a2 is deleted and links V1/V3 companions cleanly', () => {
    const store = useWorkbenchStore();
    const project = createInitialProject();
    // Delete default a2 track via tombstone
    const v0 = stageLayer(project, 'v0')!;
    v0.keys = {
      ...(v0.keys ?? {}),
      nle_audio_tracks: stageAudioTrackKeys(
        [
          { id: 'a1', name: '主声部', gain: 1, muted: false },
          { id: 'a3', name: '伴奏', gain: 1, muted: false },
        ],
        ['a2'],
      ),
      nle_meta: [],
    };
    project.assets.aud1 = { id: 'aud1', kind: 'audio', path: 'take.wav', sha256: 'b'.repeat(64), duration_smp: 48000 };
    project.asset_order.push('aud1');
    const phraseId = project.clip_order[0];
    project.clips[phraseId].asset_id = 'aud1';
    project.clips[phraseId].syllable_order = ['syl_1'];
    project.clips[phraseId].syllables = {
      syl_1: {
        id: 'syl_1',
        text: '声',
        start_smp: 0,
        end_smp: 48000,
        ipa: ['a'],
        segments: [],
        nucleus_index: 0,
        targets: [],
        anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
        overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
      },
    };
    // Place clips at 120000 smp so there is no collision with any default timeline item
    store.executeCommand({ type: 'project.replace', payload: { project } });
    sessionMedia.set('aud1', { url: 'blob:mock-audio' });
    try {
      const cmd = placeMedia(
        { asset_id: 'aud1', at_ms: 3000 },
        { store, project: store.project.value, playheadSmp: 0 },
      );
      const res = store.executeCommand(cmd);
      expect(res.ok).toBe(true);
      const clips = readTimeline(store.project.value, store.activeClipId.value);
      const placedAudio = clips.find(c => c.assetId === 'aud1');
      expect(placedAudio?.track).toBe('a1');
      const v1Companion = clips.find(c => c.track === 'v1' && c.linkedAudioId === placedAudio?.id);
      const v3Companion = clips.find(c => c.track === 'v3' && c.linkedAudioId === placedAudio?.id);
      expect(v1Companion).toBeDefined();
      expect(v1Companion?.assetId).toBeUndefined();
      expect(v3Companion).toBeDefined();
    } finally {
      sessionMedia.delete('aud1');
    }
  });

  it('keeps session media registered by importMedia before the project.replace that adds its asset', () => {
    const store = useWorkbenchStore();
    store.executeCommand({ type: 'project.replace', payload: { project: createInitialProject() } });
    const ids = ['media_fresh_vocal', 'media_fresh_xiao', 'media_fresh_pipa'];
    try {
      // Mirrors StudioStageView: importMedia() registers PCM first, then one project.replace adds the assets.
      for (const id of ids) sessionMedia.set(id, { url: 'mem:' + id, audio: {} as AudioBuffer });
      const next = JSON.parse(JSON.stringify(store.project.value)) as VcProject;
      for (const id of ids) {
        next.assets[id] = { id, kind: 'audio', path: id + '.wav', sha256: 'c'.repeat(64), duration_smp: 48000 };
        next.asset_order.push(id);
      }
      expect(store.executeCommand({ type: 'project.replace', payload: { project: next } }).ok).toBe(true);
      expect(ids.filter(id => sessionMedia.get(id)?.audio)).toEqual(ids);
    } finally {
      for (const id of ids) sessionMedia.delete(id);
    }
  });

  it('prunes orphan session media after commands while honoring import holds', () => {
    const store = useWorkbenchStore();
    store.executeCommand({ type: 'project.replace', payload: { project: createInitialProject() } });
    sessionMedia.set('orphan_held', { url: 'mem:held' });
    sessionMedia.set('orphan_free', { url: 'mem:free' });
    const hold = holdSessionMedia(['orphan_held']);
    try {
      const same = JSON.parse(JSON.stringify(store.project.value)) as VcProject;
      expect(store.executeCommand({ type: 'project.replace', payload: { project: same } }).ok).toBe(true);
      expect(sessionMedia.has('orphan_held')).toBe(true);
      expect(sessionMedia.has('orphan_free')).toBe(false);
      hold.release();
      hold.release();
      pruneSessionMedia(store.getRestorableAssetIds());
      expect(sessionMedia.has('orphan_held')).toBe(false);
    } finally {
      hold.release();
      sessionMedia.delete('orphan_held');
      sessionMedia.delete('orphan_free');
    }
  });

  it('lists every missing audible clip and tells arranger renders to be resent', () => {
    const project = createInitialProject();
    const clips = [
      makeClip('xiao', 'a2', 0, 48000, { assetId: 'media_missing_xiao', arranged: true }),
      makeClip('pipa', 'a3', 0, 48000, { assetId: 'media_missing_pipa' }),
      makeClip('linked', 'a3', 48000, 96000, { assetId: 'media_linked' }),
      makeClip('muted', 'a3', 96000, 144000, { assetId: 'media_missing_muted', muted: true }),
    ];
    sessionMedia.set('media_linked', { url: 'mem:linked', audio: {} as AudioBuffer });
    try {
      const issues = stageAudioIssues(project, project.clip_order[0], clips);
      expect(issues.map(issue => [issue.clipId, issue.reason])).toEqual([['xiao', 'resend'], ['pipa', 'relink']]);
      expect(stageAudioLimit(project, project.clip_order[0], clips)).not.toBe('');
      expect(stageAudioIssues(project, project.clip_order[0], clips.slice(2))).toEqual([]);
    } finally {
      sessionMedia.delete('media_linked');
    }
  });

  it('hides V3 subtitles by default for speech-synthesis studio transfers on fresh timelines while preserving explicit edits and singing arrangements', () => {
    // Fresh empty timeline: speech synthesis turns V3 OFF by default
    expect(resolveInitialSubtitleVisibility(true, [], {
      isUpdateExisting: false,
      hideSubtitlesByDefault: true,
    })).toBe(false);

    // Timeline with only a V0 backdrop clip still counts as fresh for voice/subtitle visibility
    expect(resolveInitialSubtitleVisibility(true, [makeClip('bg1', 'v0', 0, 48000)], {
      isUpdateExisting: false,
      hideSubtitlesByDefault: true,
    })).toBe(false);

    // Updating an existing clip respects whatever the user toggled
    expect(resolveInitialSubtitleVisibility(true, [makeClip('a1_1', 'a1', 0, 48000)], {
      isUpdateExisting: true,
      hideSubtitlesByDefault: true,
    })).toBe(true);
    expect(resolveInitialSubtitleVisibility(false, [makeClip('a1_1', 'a1', 0, 48000)], {
      isUpdateExisting: true,
      hideSubtitlesByDefault: false,
      isArrangement: true,
    })).toBe(false);

    // Appending alongside existing vocal/V3 clips keeps current visibility untouched
    expect(resolveInitialSubtitleVisibility(true, [makeClip('a1_1', 'a1', 0, 48000)], {
      isUpdateExisting: false,
      hideSubtitlesByDefault: true,
    })).toBe(true);
    expect(resolveInitialSubtitleVisibility(true, [makeClip('v3_1', 'v3', 0, 48000)], {
      isUpdateExisting: false,
      hideSubtitlesByDefault: true,
    })).toBe(true);

    // Fresh singing arrangement re-enables V3 even if an earlier speech clip had turned it off
    expect(resolveInitialSubtitleVisibility(false, [], {
      isUpdateExisting: false,
      isArrangement: true,
    })).toBe(true);
  });

  it('batches 2D export contour prefetch via /vtl/batch-contours with automatic retry on transient timeout', async () => {
    const project = createInitialProject();
    const phraseId = project.clip_order[0];
    const basePose = Array.from({ length: 19 }, (_, idx) => Number((idx * 0.05).toFixed(3)));
    const poseFrames = Array.from({ length: 6 }, (_, i) => ({
      u: i / 5,
      params: basePose.map((v, idx) => Number((v + i * 0.02 + idx * 0.001).toFixed(4))),
    }));
    const v1Clip = makeClip('v1_export', 'v1', 0, SAMPLE_RATE_HZ, { poseFrames });
    const poseSpy = vi.spyOn(defaultVtlTransport, 'requestPoseRaw');
    let attempts = 0;
    const batchSpy = vi.spyOn(defaultVtlTransport, 'requestBatchContours').mockImplementation(async (body) => {
      attempts++;
      if (attempts === 1) {
        return {
          ok: false,
          error: { code: 'not_found', field: 'vtl.batch-contours', hint: 'connect ETIMEDOUT 127.0.0.1:3001' },
        };
      }
      return {
        ok: true,
        value: {
          ok: true,
          speaker: body.speaker,
          parts: ['tongue'],
          part_sizes: [2],
          items: body.poses.map((p) => ({
            pts: [0, 0, 1, 1],
            nasal: 0.01,
            lm: p.slice(8, 16),
            amin_cm2: 0.5,
            f1_hz: 0,
            f2_hz: 0,
            f3_hz: 0,
          })),
        } as never,
      };
    });
    try {
      const samples = [0, 8000, 16000, 24000, 32000, 40000];
      await prefetchStageExportPoses(project, phraseId, [v1Clip], samples);
      expect(attempts).toBe(2);
      expect(batchSpy).toHaveBeenCalledTimes(2);
      expect(batchSpy.mock.calls[0][0].poses.length).toBeGreaterThan(1);
      expect(poseSpy).not.toHaveBeenCalled();

      // Second call over the exact same timestamps hits memory cache with 0 extra HTTP requests
      await prefetchStageExportPoses(project, phraseId, [v1Clip], samples);
      expect(batchSpy).toHaveBeenCalledTimes(2);
    } finally {
      batchSpy.mockRestore();
      poseSpy.mockRestore();
    }
  });

  it('retries resolveVtlPose on transient transport failure instead of returning null immediately', async () => {
    clearVtlPoseClientCache();
    let calls = 0;
    const poseSpy = vi.spyOn(defaultVtlTransport, 'requestPoseRaw').mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: false,
          error: { code: 'not_found', field: 'vtl.pose', hint: 'connect ETIMEDOUT 127.0.0.1:3001' },
        };
      }
      return { ok: true, value: { ok: true, contours: { tongue: [[0, 0]] }, nasal_area: 0.01 } };
    });
    try {
      const res = await resolveVtlPose(
        {
          speaker: 'JD2',
          section_count: 65,
          params: Array.from({ length: 19 }, () => 0.123),
          lip_width: 1,
          larynx_height: 0,
          manual_root: false,
          tongue_shape: [0, 0, 0, 0],
          lip_shape: [0, 0, 0, 0],
        },
        { retries: 2, timeoutMs: 5000 },
      );
      expect(calls).toBe(2);
      expect(res?.contours).toBeDefined();
    } finally {
      poseSpy.mockRestore();
      clearVtlPoseClientCache();
    }
  });

  it('auto-expands V1/V3 sub-lanes for multi-vocal arrangement transfers without placement collision', () => {
    const project = createInitialProject();
    const baseClip = {
      ...project.clips[project.clip_order[0]],
      syllable_order: ['syl_1'],
      syllables: {
        syl_1: {
          id: 'syl_1',
          text: '天',
          ipa: ['tʰ', 'j', 'ɛ', 'n'],
          nucleus_index: 2,
          start_smp: 0,
          end_smp: SAMPLE_RATE_HZ,
          anchor: { policy: 'nucleus_on_beat' as const, lead_ms: 0, bias_ms: 0 },
          segments: [{ id: 's0', ipa: 'a', start_smp: 0, end_smp: SAMPLE_RATE_HZ, role: 'nucleus' as const, elastic: true, voiced: true }],
          targets: [],
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    };
    const duration = 211 * SAMPLE_RATE_HZ;
    const sequence: NleClip[] = [];
    const tracks = ['a1', 'a2', 'a4'] as const;

    for (let i = 0; i < tracks.length; i++) {
      const audio: NleClip = {
        id: `vocal_${i}`,
        track: tracks[i],
        label: `Voice ${i + 1}`,
        startSmp: 0,
        endSmp: duration,
        sourceStartSmp: 0,
        sourceLength: duration,
        phraseId: baseClip.id,
      };
      sequence.push(audio);
      const companions = voiceCompanionClips(audio, baseClip, [{ u: 0, params: Array(19).fill(0) }]);
      sequence.push(...placeVisualCompanionsInProject(project, sequence, companions, {
        autoExpandLanes: true,
        dropOverflow: true,
      }));
    }

    expect(stageVisualLaneCount(project, 'v1')).toBe(3);
    expect(stageVisualLaneCount(project, 'v3')).toBe(3);
    expect(placementCollision([], sequence)).toBeUndefined();
    const v1Lanes = sequence.filter(c => c.track === 'v1').map(c => c.visualLane ?? 0);
    const v3Lanes = sequence.filter(c => c.track === 'v3').map(c => c.visualLane ?? 0);
    expect(v1Lanes).toEqual([0, 1, 2]);
    expect(v3Lanes).toEqual([0, 1, 2]);
  });

  it('encodes audioBufferFileAsync byte-identically to audioBufferFile and caches downloadsDir', async () => {
    const fakeBuf = {
      numberOfChannels: 2,
      sampleRate: SAMPLE_RATE_HZ,
      length: 2048,
      duration: 2048 / SAMPLE_RATE_HZ,
      getChannelData: (ch: number) => {
        const arr = new Float32Array(2048);
        for (let i = 0; i < arr.length; i++) arr[i] = Math.sin((i + ch * 17) * 0.05) * 0.6;
        return arr;
      },
    } as unknown as AudioBuffer;

    const syncFile = audioBufferFile(fakeBuf, 'test-stem');
    const prog: number[] = [];
    const asyncFile = await audioBufferFileAsync(fakeBuf, 'test-stem', undefined, (f) => prog.push(f));
    expect(asyncFile.name).toBe('test-stem.wav');
    expect(prog.at(-1)).toBe(1);
    expect(new Uint8Array(await asyncFile.arrayBuffer())).toEqual(new Uint8Array(await syncFile.arrayBuffer()));

    resetDownloadDirectoryCache();
    const mockDownloadsDir = '/mock/downloads';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, downloadsDir: mockDownloadsDir }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    try {
      const dir = await preloadDownloadDirectory();
      expect(dir).toBe(mockDownloadsDir);
      expect(getCachedDownloadDirectory()).toBe(mockDownloadsDir);
      // Subsequent call hits cache without another fetch
      expect(await preloadDownloadDirectory()).toBe(mockDownloadsDir);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      resetDownloadDirectoryCache();
    }
  });

  it('computes normalized Figura title bounds for singing/speech, CJK/Latin, and empty titles', () => {
    const cjkSing = computeFiguraTitleBounds(1280, 720, '琵琶行');
    expect(cjkSing.left).toBeGreaterThan(0.7);
    expect(cjkSing.right).toBeLessThanOrEqual(1);
    expect(cjkSing.top).toBeGreaterThan(0);
    expect(cjkSing.bottom).toBeLessThanOrEqual(1);
    expect(cjkSing.right - cjkSing.left).toBeGreaterThan(0.15);
    expect(cjkSing.bottom - cjkSing.top).toBeGreaterThan(0.4);

    // Resolution-invariant normalized box between playback (960x540) and paused (1280x720)
    const cjkHalf = computeFiguraTitleBounds(960, 540, '琵琶行');
    expect(Math.abs(cjkHalf.left - cjkSing.left)).toBeLessThan(0.01);
    expect(Math.abs(cjkHalf.right - cjkSing.right)).toBeLessThan(0.01);
    expect(Math.abs(cjkHalf.top - cjkSing.top)).toBeLessThan(0.01);
    expect(Math.abs(cjkHalf.bottom - cjkSing.bottom)).toBeLessThan(0.01);

    // Speech layout sits narrower on the right edge than singing layout
    const cjkSpeech = computeFiguraTitleBounds(1280, 720, '普通话朗读', { speechLayout: true, seal: '普通话' });
    expect(cjkSpeech.left).toBeGreaterThan(cjkSing.left);
    expect(cjkSpeech.bottom).toBeLessThanOrEqual(0.92);

    // Non-CJK rotated Latin title stays clamped inside [0, 1]
    const latin = computeFiguraTitleBounds(1280, 720, 'VoxFigura Phonetics Demo', { speechLayout: false }, 380);
    expect(latin.left).toBeGreaterThan(0.7);
    expect(latin.right).toBeLessThanOrEqual(1);
    expect(latin.top).toBeGreaterThanOrEqual(0);
    expect(latin.bottom).toBeLessThanOrEqual(1);

    // Blank title still covers the moon so users can click to enter a title
    const blank = computeFiguraTitleBounds(1280, 720, '');
    expect(blank.right - blank.left).toBeGreaterThan(0.18);
    expect(blank.bottom - blank.top).toBeGreaterThan(0.35);
  });

  it('replaces implicit unsaved default voice clips on first transfer so A1/V1 stay single-lane and auto-hide V3', () => {
    const project = createInitialProject();
    const clipId = project.clip_order[0];
    project.clips[clipId] = {
      ...project.clips[clipId],
      start_smp: 0,
      end_smp: SAMPLE_RATE_HZ * 2,
    };
    expect(hasSavedTimeline(project)).toBe(false);
    expect(readTimeline(project, clipId).some(c => c.id === 'c_v1_1')).toBe(true);

    const prepared = prepareTransferBaseTimeline(project, clipId, { clipLengthSmp: SAMPLE_RATE_HZ * 5 });
    expect(prepared.replacedImplicitDefault).toBe(true);
    expect(prepared.sequence.some(c => c.id === 'c_a1_1' || c.id === 'c_v1_1' || c.id === 'c_v3_1')).toBe(false);
    const bg = prepared.sequence.find(c => c.id === 'c_v0_1');
    expect(bg?.endSmp).toBeGreaterThanOrEqual(SAMPLE_RATE_HZ * 5);

    const tracks = stageAudioSettings(project);
    const chosenTrack = pickTransferVocalTrack(tracks, prepared.sequence, 0, SAMPLE_RATE_HZ * 5);
    expect(chosenTrack).toBe('a1');

    // Fresh speech transfer now hides V3 subtitles by default instead of being blocked by implicit c_v3_1
    expect(resolveInitialSubtitleVisibility(true, prepared.sequence, {
      isUpdateExisting: false,
      hideSubtitlesByDefault: true,
    })).toBe(false);

    // Once timeline is explicitly saved, subsequent transfers preserve existing A1 and pick A2 cleanly
    const savedA1 = makeClip('real_a1', 'a1', 0, SAMPLE_RATE_HZ * 3);
    const v0 = stageLayer(project, 'v0')!;
    v0.keys = { ...(v0.keys ?? {}), nle_meta: timelineKeys([savedA1]) };
    expect(hasSavedTimeline(project)).toBe(true);
    const second = prepareTransferBaseTimeline(project, clipId, { clipLengthSmp: SAMPLE_RATE_HZ * 3 });
    expect(second.replacedImplicitDefault).toBe(false);
    expect(second.sequence.map(c => c.id)).toEqual(['real_a1']);
    expect(pickTransferVocalTrack(tracks, second.sequence, 0, SAMPLE_RATE_HZ * 3)).toBe('a2');
  });

  it('keeps multi-V1 vocal tracts inside canvas bounds without left-edge clipping or covering speech poster', () => {
    const speech0 = resolveMultiTractPlacement({
      w: 1280,
      h: 720,
      ratio: 0.65,
      index: 0,
      count: 2,
      figuraBand: 'speech',
      v1Untouched: true,
      baseTransform: DEFAULT_TRANSFORMS.v1,
    });
    const speech1 = resolveMultiTractPlacement({
      w: 1280,
      h: 720,
      ratio: 0.65,
      index: 1,
      count: 2,
      figuraBand: 'speech',
      v1Untouched: true,
      baseTransform: DEFAULT_TRANSFORMS.v1,
    });
    expect(speech0.cx - speech0.width / 2).toBeGreaterThanOrEqual(0);
    expect(speech0.cx + speech0.width / 2).toBeLessThanOrEqual(1280 * 0.35);
    expect(speech1.cx + speech1.width / 2).toBeLessThanOrEqual(1280 * 0.35);
    expect(speech1.cy).toBeGreaterThan(speech0.cy);

    // Non-figura / generic multi-tract never shifts index 0 to x = 0 off-screen
    const gen0 = resolveMultiTractPlacement({
      w: 1280,
      h: 720,
      ratio: 0.65,
      index: 0,
      count: 2,
      figuraBand: 'none',
      v1Untouched: true,
      baseTransform: DEFAULT_TRANSFORMS.v1,
    });
    const gen1 = resolveMultiTractPlacement({
      w: 1280,
      h: 720,
      ratio: 0.65,
      index: 1,
      count: 2,
      figuraBand: 'none',
      v1Untouched: true,
      baseTransform: DEFAULT_TRANSFORMS.v1,
    });
    expect(gen0.cx - gen0.width / 2).toBeGreaterThanOrEqual(0);
    expect(gen1.cx + gen1.width / 2).toBeLessThanOrEqual(1280);
    expect(gen1.cx).toBeGreaterThan(gen0.cx);
  });

  it('persists lookTitleScale in StageCinemaConfig and scales Figura title bounds cleanly', () => {
    const project = createInitialProject();
    expect(readStageCinemaConfig(project).lookTitleScale).toBe(1);

    const v0 = stageLayer(project, 'v0')!;
    v0.keys = {
      ...(v0.keys ?? {}),
      cinema_fx: stageCinemaKeys({ ...DEFAULT_STAGE_CINEMA, lookTitleScale: 1.35 }),
    };
    expect(readStageCinemaConfig(project).lookTitleScale).toBeCloseTo(1.35, 4);

    // Out-of-bounds values clamp safely into [0.5, 1.6]
    v0.keys.cinema_fx = stageCinemaKeys({ ...DEFAULT_STAGE_CINEMA, lookTitleScale: 4.5 });
    expect(readStageCinemaConfig(project).lookTitleScale).toBe(1.6);
    v0.keys.cinema_fx = stageCinemaKeys({ ...DEFAULT_STAGE_CINEMA, lookTitleScale: 0.1 });
    expect(readStageCinemaConfig(project).lookTitleScale).toBe(0.5);

    const smallBounds = computeFiguraTitleBounds(1280, 720, '北风跟太阳', { speechLayout: true, titleScale: 0.65 });
    const baseBounds = computeFiguraTitleBounds(1280, 720, '北风跟太阳', { speechLayout: true, titleScale: 1.0 });
    const largeBounds = computeFiguraTitleBounds(1280, 720, '北风跟太阳', { speechLayout: true, titleScale: 1.35 });
    expect(smallBounds.bottom - smallBounds.top).toBeLessThan(baseBounds.bottom - baseBounds.top);
    expect(largeBounds.bottom - largeBounds.top).toBeGreaterThan(baseBounds.bottom - baseBounds.top);
    expect(largeBounds.bottom).toBeLessThanOrEqual(1);
    expect(largeBounds.top).toBeGreaterThanOrEqual(0);

    const smallLat = computeFiguraTitleBounds(1280, 720, 'UntPhesoca', { speechLayout: true, titleScale: 0.7 });
    const largeLat = computeFiguraTitleBounds(1280, 720, 'UntPhesoca', { speechLayout: true, titleScale: 1.3 });
    expect(largeLat.bottom - largeLat.top).toBeGreaterThan(smallLat.bottom - smallLat.top);
  });

  it('keeps empty Studio NLE canvas width at least the visible viewport width', () => {
    // Reproduces zoomed-out 73s timeline after deleting all clips (totalSec = 1, pxPerSec = 15.5)
    expect(computeNleCanvasWidth(1, 15.5, 1280)).toBe(1280);
    // Content wider than viewport still expands for horizontal scrolling
    expect(computeNleCanvasWidth(73.62, 155, 1280)).toBeGreaterThan(10000);
    // Non-finite or tiny viewport width still enforces safe floor >= 200
    expect(computeNleCanvasWidth(1, 15.5, Number.NaN)).toBe(200);
  });

  it('resolves research WAV export buffers and allows on-demand synthesis when buffer is empty', () => {
    const project = createInitialProject();
    const baseClip = project.clips[project.clip_order[0]];
    const clip = {
      ...baseClip,
      start_smp: 0,
      end_smp: SAMPLE_RATE_HZ,
      syllable_order: ['s0'],
      syllables: {
        s0: {
          id: 's0',
          text: '啊',
          ipa: ['a'],
          nucleus_index: 0,
          start_smp: 0,
          end_smp: SAMPLE_RATE_HZ,
          anchor: { policy: 'speech_timing' as const, lead_ms: null, bias_ms: 0 },
          segments: [{ id: 'p0', ipa: 'a', start_smp: 0, end_smp: SAMPLE_RATE_HZ, role: 'nucleus' as const, elastic: true, voiced: true }],
          targets: [],
          overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
        },
      },
    };
    const fakeBuf = { length: 1024 } as unknown as AudioBuffer;

    // Falls back to annotationAudioBuffer when lastAudioBuffer is cleared
    expect(resolveExportAudioBuffer({
      hasArrangement: false,
      researchTab: 'annotation',
      lastAudioBuffer: null,
      annotationAudioBuffer: fakeBuf,
      m27DecodedBuffer: null,
    })).toBe(fakeBuf);

    // Uses M27 decoded buffer on M27 reconstruction tab
    expect(resolveExportAudioBuffer({
      hasArrangement: false,
      researchTab: 'm27',
      lastAudioBuffer: null,
      annotationAudioBuffer: null,
      m27DecodedBuffer: fakeBuf,
    })).toBe(fakeBuf);

    // Enables on-demand WAV synthesis when no cached buffer exists but clip has segments
    expect(resolveWavExportReadiness({
      audioBuffer: null,
      isResearch: true,
      hasArrangement: false,
      clip,
    })).toBe('synthesize');

    // Empty clip stays unavailable
    expect(resolveWavExportReadiness({
      audioBuffer: null,
      isResearch: true,
      hasArrangement: false,
      clip: { ...clip, syllable_order: [], syllables: {} },
    })).toBe('unavailable');
  });
});

import {
  evalCurveAt,
  resolvePresetSource14Pa,
  TIMING_PROSODY_GROUP,
  VOQS_BUILTIN_PRESET_DEFAULTS,
  type MixerAlignInfo,
  type MixerAnalysis,
  type MixerGroup,
  type MixerMeta,
  type MixerPreset,
  type MixerRender,
} from '@/components/research/voice-mixer';
import { legacySource9PaToSource14Pa } from '@/components/research/voice-mixer-m33';
import type { MorphKnot } from '@/vendor/m27-voice-morph/curve-editor.js';
import { ANALYSIS_HOP_SAMPLES, ANALYSIS_SAMPLE_RATE_HZ } from './browser-analysis-frontends';
import { analyzeBrowserTract50Hz, decodeBrowserAnalysisAudio } from './browser-audio-analysis';
import { M27_LIMITS } from './browser-m27';
import { synthesizeBrowserDense } from './browser-synthesis';
import { encodeMonoWavBase64 } from './wav-encoding';

const CUSTOM_PRESETS_KEY = 'voxfigura.browser-voice-mixer-presets.v1';
const MAX_CACHED_CLIPS = 12;

interface CachedClip {
  id: string;
  name: string;
  wavBase64: string;
  pcm16k: Float32Array;
  rows27: number[][];
  voicedGate: number[];
  speechGate: number[];
  waveformPeaks: number[];
  durSec: number;
  medianF0Hz: number;
  baselineCache: Map<string, string>;
}

const clipCache = new Map<string, CachedClip>();

const BUILTIN_GROUPS: MixerGroup[] = [
  {
    id: 'glottis',
    label: '发声态与声门 (XB..SHIM)',
    desc: '声门闭合度、后裂隙、相位滞后、周期振幅与微扰抖动',
    recommended_delta: false,
    coupling_note: '移植目标的发声态与嗓音质感',
  },
  {
    id: 'f0_pr',
    label: '基频与肺下压 (F0, PR)',
    desc: '基频轮廓与肺部驱动气压的整体能量包络',
    recommended_delta: false,
    coupling_note: '移植语调起伏与重音强弱',
  },
  TIMING_PROSODY_GROUP,
  {
    id: 'tract_all',
    label: '整套声道滤波器 (17维)',
    desc: '全部口腔/咽腔/唇/软腭构音轨迹',
    recommended_delta: false,
    coupling_note: '完整移植第二人的构音方式与口音',
  },
  {
    id: 'lips',
    label: '唇部构形 (LP, LD)',
    desc: '双唇前突与开合度',
    recommended_delta: false,
  },
  {
    id: 'velum',
    label: '软腭与鼻化 (VS, VO)',
    desc: '软腭形状与腭咽口面积',
    recommended_delta: false,
  },
  {
    id: 'larynx',
    label: '喉位与舌骨 (HX, HY)',
    desc: '舌骨前后高低偏移，改变声道总长与音色明暗',
    recommended_delta: true,
  },
  {
    id: 'tongue_jaw',
    label: '舌颌组 (JX, JA, TC, TT, TB, TS)',
    desc: '下颌与舌体/舌尖/舌叶/舌侧缘联动整体',
    recommended_delta: true,
  },
  {
    id: 'speaker',
    label: '说话人音色 (Vox2Spk)',
    desc: '选择主导或过渡的目标参考音色',
    recommended_delta: false,
    is_speaker: true,
  },
];

const GROUP_ROW_INDICES: Record<string, readonly number[]> = {
  tract_all: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  lips: [4, 5],
  velum: [6, 7],
  larynx: [0, 1],
  tongue_jaw: [2, 3, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  f0_pr: [17, 18],
  glottis: [19, 20, 21, 22, 23, 24, 25, 26],
};

function readCustomPresets(): MixerPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MixerPreset[]) : [];
  } catch {
    return [];
  }
}

function writeCustomPresets(items: MixerPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(items));
  } catch {
    /* ignore storage quota failures */
  }
}

const BUILTIN_PRESET_F0_TARGET_HZ: Readonly<Record<string, number>> = {
  creaky: 66,
  falsetto: 400,
  creak: 34,
  whispery_creaky: 60,
  whispery_falsetto: 360,
  creaky_falsetto: 340,
  whispery_creaky_falsetto: 310,
};

function builtinPresets(): MixerPreset[] {
  return Object.entries(VOQS_BUILTIN_PRESET_DEFAULTS).map(([id, def]) => ({
    id,
    label: def.label,
    desc: def.desc,
    f0_shift_semitones: def.f0_shift_semitones,
    ...(id in BUILTIN_PRESET_F0_TARGET_HZ ? { f0_target_hz: BUILTIN_PRESET_F0_TARGET_HZ[id] } : {}),
    default_f0_coupling: def.default_f0_coupling,
    is_voiceless_target: id === 'whisper' || id === 'voiceless',
    builtin: true,
    source9_phys_pa: [...def.source9_phys_pa],
    ...(def.source14_phys_pa ? { source14_phys_pa: [...def.source14_phys_pa] } : {}),
  }));
}

function allPresetsList(): MixerPreset[] {
  return [...builtinPresets(), ...readCustomPresets()];
}

function computeWaveformPeaks(pcm: Float32Array, bins = 240): number[] {
  if (!pcm.length) return new Array<number>(bins).fill(0);
  const count = Math.max(16, Math.min(bins, pcm.length));
  const out = new Array<number>(count);
  let maxVal = 1e-5;
  for (let i = 0; i < count; i++) {
    const a = Math.floor((i * pcm.length) / count);
    const b = Math.max(a + 1, Math.floor(((i + 1) * pcm.length) / count));
    let peak = 0;
    for (let j = a; j < b; j++) peak = Math.max(peak, Math.abs(pcm[j]));
    out[i] = peak;
    if (peak > maxVal) maxVal = peak;
  }
  return out.map((v) => Number((v / maxVal).toFixed(4)));
}

function sigmoid(x: number): number {
  const clamped = Math.max(-30, Math.min(30, x));
  return 1 / (1 + Math.exp(-clamped));
}

function smoothCurveAntiClick(values: readonly number[], smoothMs = 25, fps = 50): number[] {
  const n = values.length;
  if (n <= 2 || smoothMs <= 0.5) return values.map((v) => Math.max(0, Math.min(1, v)));
  const sigmaFrames = Math.max(0.35, (smoothMs / 1000) * fps * 0.5);
  const radius = Math.min(Math.max(1, n - 1), Math.max(1, Math.ceil(3 * sigmaFrames)));
  const kernel: number[] = [];
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigmaFrames) ** 2);
    kernel.push(w);
    sum += w;
  }
  const normKernel = kernel.map((w) => w / sum);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      acc += values[idx] * normKernel[k + radius];
    }
    out[i] = Math.max(0, Math.min(1, acc));
  }
  return out;
}

function computeGates(rows: number[][], f0Raw: (number | null)[]): { voiced: number[]; speech: number[]; medianF0: number } {
  const voicedF0: number[] = [];
  const rawVoiced: number[] = [];
  const rawSpeech: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const prGate = sigmoid((r[18] - 95) / 32);
    const raGate = sigmoid((r[23] - 0.22) / 0.08);
    const periodicity = f0Raw[i] !== null ? Math.max(raGate, 0.75) : raGate;
    rawVoiced.push(prGate * periodicity);
    rawSpeech.push(prGate);
    if (r[18] > 120 && r[23] > 0.12 && f0Raw[i] !== null && r[17] > 20) voicedF0.push(r[17]);
  }
  const voiced = smoothCurveAntiClick(rawVoiced, 24, 50).map((v) => Number(v.toFixed(3)));
  const speech = smoothCurveAntiClick(rawSpeech, 24, 50).map((v) => Number(v.toFixed(3)));
  voicedF0.sort((a, b) => a - b);
  const medianF0 = voicedF0.length ? voicedF0[Math.floor(voicedF0.length / 2)] : 165;
  return { voiced, speech, medianF0 };
}

function smoothWeights(raw: number[], smoothMs: number): number[] {
  return smoothCurveAntiClick(raw, smoothMs, 50);
}

function sampleCurve(knots: MorphKnot[] | undefined, n: number, interp: 'smoothstep' | 'linear', smoothMs: number): number[] {
  const safe = knots?.length ? knots : [{ t: 0, v: 0 }, { t: 1, v: 0 }];
  const raw = Array.from({ length: n }, (_, i) => {
    const u = n > 1 ? i / (n - 1) : 0;
    return Math.max(0, Math.min(1, evalCurveAt(safe, u, interp)));
  });
  return smoothWeights(raw, smoothMs);
}

function mapSource14ToGlottis9Pa(s14: readonly number[]): number[] {
  return [s14[0], s14[1], s14[2], s14[3], s14[4], s14[5], Math.max(-1, Math.min(1, s14[8] * 1.6)), s14[6], s14[12]];
}

function resolveTargetGlottis27(customSrc14?: readonly number[], preset?: MixerPreset): number[] {
  // M27 columns 18..26 stay strictly in Pa: [PR(Pa), XB, XT, CA, LAG, RA, PS, FL, SHIM]
  if (customSrc14?.length === 14) return mapSource14ToGlottis9Pa(customSrc14);
  if (preset?.source9_phys_pa?.length === 9) return [...preset.source9_phys_pa];
  if (preset) {
    const s14 = resolvePresetSource14Pa(preset);
    if (s14?.length === 14) return mapSource14ToGlottis9Pa(s14);
  }
  return [...VOQS_BUILTIN_PRESET_DEFAULTS.modal.source9_phys_pa];
}

async function renderRowsToWavBase64(
  rows27: number[][],
  speakerWavBase64: string,
  audioGain: 'peak' | 'original',
  signal?: AbortSignal,
): Promise<string> {
  const n50 = rows27.length;
  const ctx = new OfflineAudioContext(1, Math.max(1, n50 * 960), 48000);
  const rendered = await synthesizeBrowserDense(
    {
      speaker: 'JD2',
      step_hz: 50,
      tract_frames: rows27.map((r) => [...r.slice(0, 14), 0, 0, ...r.slice(14, 17)]),
      f0_hz: rows27.map((r) => Math.max(25, r[17])),
      pressure_pa: rows27.map((r) => Math.max(0, r[18])),
      glottis_frames: rows27.map((r) => r.slice(19, 27)),
      sample_count: n50 * 960,
      audio_gain: audioGain,
      predict_articulation: false,
      ...(speakerWavBase64 ? { speaker_wav_base64: speakerWavBase64 } : { speaker_profile: 'default-male' }),
    },
    ctx,
    signal,
  );
  return encodeMonoWavBase64(rendered.buffer.getChannelData(0), rendered.buffer.sampleRate);
}

function requireClip(clipId: unknown): CachedClip {
  if (typeof clipId !== 'string' || !clipCache.has(clipId)) {
    throw new Error('录音分析已失效，请重新分析音频。');
  }
  const clip = clipCache.get(clipId)!;
  clipCache.delete(clipId);
  clipCache.set(clipId, clip);
  return clip;
}

function warpFrameIndex(
  tA: number,
  durA: number,
  durB: number,
  anchors: readonly { t_a: number; t_b: number }[] | undefined,
  nB: number,
): number {
  let tB: number;
  if (anchors && anchors.length >= 2) {
    const sorted = [...anchors].sort((x, y) => x.t_a - y.t_a);
    if (tA <= sorted[0].t_a) {
      tB = sorted[0].t_a > 0 ? (tA / sorted[0].t_a) * sorted[0].t_b : sorted[0].t_b;
    } else if (tA >= sorted[sorted.length - 1].t_a) {
      const last = sorted[sorted.length - 1];
      const remA = Math.max(1e-4, durA - last.t_a);
      tB = last.t_b + ((tA - last.t_a) / remA) * Math.max(0, durB - last.t_b);
    } else {
      let lo = sorted[0];
      let hi = sorted[sorted.length - 1];
      for (let k = 0; k < sorted.length - 1; k++) {
        if (tA >= sorted[k].t_a && tA <= sorted[k + 1].t_a) {
          lo = sorted[k];
          hi = sorted[k + 1];
          break;
        }
      }
      const u = (tA - lo.t_a) / Math.max(1e-6, hi.t_a - lo.t_a);
      tB = lo.t_b + (hi.t_b - lo.t_b) * u;
    }
  } else {
    tB = durA > 0 ? (tA / durA) * durB : tA;
  }
  const idx = Math.round((tB / Math.max(1e-6, durB)) * (nB - 1));
  return Math.max(0, Math.min(nB - 1, idx));
}

export async function browserMixerRequest<T>(body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!body) {
    const meta: MixerMeta = {
      model_source: 'project_bundle',
      engine_mode: 'm27',
      source_dim: 9,
      cuda_available: false,
      presets: allPresetsList(),
      groups: BUILTIN_GROUPS,
      synthesizers: [{ id: 'neural', label: 'Tract2Vox-Lite 神经合成' }],
    };
    return meta as unknown as T;
  }

  const action = body.action;
  if (action === 'analyze') {
    const wavB64 = String(body.wav_base64 ?? '');
    if (!wavB64) throw new Error('缺少音频数据');
    const started = performance.now();
    const raw = Uint8Array.from(atob(wavB64), (ch) => ch.charCodeAt(0));
    const pcm16k = await decodeBrowserAnalysisAudio(new Blob([raw], { type: 'audio/wav' }));
    const analysis = await analyzeBrowserTract50Hz(pcm16k, true, signal ?? AbortSignal.timeout(90_000));
    const rows27 = Array.from({ length: analysis.frames }, (_, i) => [
      ...analysis.values.subarray(i * 27, (i + 1) * 27),
    ]);
    const { voiced, speech, medianF0 } = computeGates(rows27, analysis.f0Hz);
    const clipId = crypto.randomUUID();
    const durSec = Number((pcm16k.length / ANALYSIS_SAMPLE_RATE_HZ).toFixed(3));
    const peaks = computeWaveformPeaks(pcm16k);
    const cached: CachedClip = {
      id: clipId,
      name: 'audio',
      wavBase64: wavB64,
      pcm16k,
      rows27,
      voicedGate: voiced,
      speechGate: speech,
      waveformPeaks: peaks,
      durSec,
      medianF0Hz: medianF0,
      baselineCache: new Map(),
    };
    clipCache.set(clipId, cached);
    while (clipCache.size > MAX_CACHED_CLIPS) {
      const oldest = clipCache.keys().next().value;
      if (oldest) clipCache.delete(oldest);
      else break;
    }
    const result: MixerAnalysis = {
      clip_id: clipId,
      engine_mode: 'm27',
      dur_sec: durSec,
      n_frames: analysis.frames,
      invert_ms: Math.round(performance.now() - started),
      device_effective: 'cpu',
      waveform_peaks: peaks,
      voiced_gate: voiced,
      speech_gate: speech,
      f0_hz: rows27.map((r) => Number(r[17].toFixed(2))),
      pr_norm: rows27.map((r) => Number(Math.max(-1, Math.min(1, (r[18] / 1600) * 2 - 1)).toFixed(4))),
    };
    return { ok: true, ...result } as unknown as T;
  }

  if (action === 'save_preset') {
    const label = String(body.label ?? '').trim();
    if (!label) throw new Error('请填写预设名称');
    const custom = readCustomPresets();
    const s14 = Array.isArray(body.source14_phys_pa) ? (body.source14_phys_pa as number[]) : undefined;
    const item: MixerPreset = {
      id: crypto.randomUUID(),
      label,
      desc: String(body.desc ?? '浏览器端保存的自定义发声预设'),
      f0_shift_semitones: Number(body.f0_shift_semitones ?? 0),
      f0_target_hz: typeof body.f0_target_hz === 'number' ? body.f0_target_hz : null,
      default_f0_coupling: Boolean(body.default_f0_coupling),
      is_voiceless_target: Boolean(body.is_voiceless_target),
      builtin: false,
      ...(s14?.length === 14
        ? {
            source14_phys_pa: s14,
            source9_phys_pa: mapSource14ToGlottis9Pa(s14),
          }
        : {}),
    };
    writeCustomPresets([...custom, item]);
    return { ok: true, preset: item } as unknown as T;
  }

  if (action === 'update_preset') {
    const pid = String(body.preset_id ?? '');
    const custom = readCustomPresets();
    const idx = custom.findIndex((p) => p.id === pid);
    if (idx < 0) throw new Error('仅可修改自定义预设');
    const nextS14 = Array.isArray(body.source14_phys_pa) && body.source14_phys_pa.length === 14
      ? (body.source14_phys_pa as number[])
      : undefined;
    const updated: MixerPreset = {
      ...custom[idx],
      ...(typeof body.label === 'string' && body.label.trim() ? { label: body.label.trim() } : {}),
      ...(typeof body.desc === 'string' ? { desc: body.desc } : {}),
      ...(typeof body.f0_shift_semitones === 'number' ? { f0_shift_semitones: body.f0_shift_semitones } : {}),
      ...(body.f0_target_hz !== undefined ? { f0_target_hz: body.f0_target_hz as number | null } : {}),
      ...(body.default_f0_coupling !== undefined ? { default_f0_coupling: Boolean(body.default_f0_coupling) } : {}),
      ...(body.is_voiceless_target !== undefined ? { is_voiceless_target: Boolean(body.is_voiceless_target) } : {}),
      ...(nextS14
        ? {
            source14_phys_pa: nextS14,
            source9_phys_pa: mapSource14ToGlottis9Pa(nextS14),
          }
        : {}),
    };
    custom[idx] = updated;
    writeCustomPresets(custom);
    return { ok: true, preset: updated } as unknown as T;
  }

  if (action === 'delete_preset') {
    const pid = String(body.preset_id ?? '');
    const custom = readCustomPresets();
    const next = custom.filter((p) => p.id !== pid);
    writeCustomPresets(next);
    return { ok: true, deleted_id: pid } as unknown as T;
  }

  const clip = requireClip(body.clip_id);
  const audioGain = body.audio_gain === 'original' ? 'original' : 'peak';

  if (action === 'extract_preset') {
    const label = String(body.label ?? '').trim();
    if (!label) throw new Error('请填写预设名称');
    const active = clip.rows27.filter((_, i) => clip.voicedGate[i] > 0.5);
    const pool = active.length ? active : clip.rows27;
    const avg = (col: number) => pool.reduce((s, r) => s + r[col], 0) / Math.max(1, pool.length);
    const src9 = [
      Number(avg(18).toFixed(1)),
      Number(avg(19).toFixed(3)),
      Number(avg(20).toFixed(3)),
      Number(avg(21).toFixed(3)),
      Number(avg(22).toFixed(3)),
      Number(avg(23).toFixed(3)),
      Number(avg(24).toFixed(3)),
      Number(avg(25).toFixed(1)),
      Number(avg(26).toFixed(1)),
    ];
    const item: MixerPreset = {
      id: crypto.randomUUID(),
      label,
      desc: '从当前录音稳态帧提取的自定义声源预设',
      f0_shift_semitones: 0,
      default_f0_coupling: false,
      is_voiceless_target: false,
      builtin: false,
      source9_phys_pa: src9,
      source14_phys_pa: legacySource9PaToSource14Pa(src9),
    };
    writeCustomPresets([...readCustomPresets(), item]);
    return { ok: true, preset: item } as unknown as T;
  }

  if (action === 'render_baseline') {
    const cached = clip.baselineCache.get(audioGain);
    const baselineB64 = cached ?? (await renderRowsToWavBase64(clip.rows27, clip.wavBase64, audioGain, signal));
    clip.baselineCache.set(audioGain, baselineB64);
    return {
      ok: true,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: 'Tract2Vox-Lite 神经合成',
      device_effective: 'cpu',
    } as unknown as T;
  }

  const interp = body.interp_mode === 'linear' ? 'linear' : 'smoothstep';
  const smoothMs = Number(body.smooth_ms ?? 25);
  const gate = body.voicing_gate !== false;
  const f0Coupling = Boolean(body.f0_coupling);
  const started = performance.now();

  if (action === 'render_preset') {
    const presetId = String(body.preset_id ?? 'modal');
    const preset = allPresetsList().find((p) => p.id === presetId);
    const customSrc14 = Array.isArray(body.custom_source14_pa) && body.custom_source14_pa.length === 14
      ? (body.custom_source14_pa as number[])
      : undefined;
    const targetGlot27 = resolveTargetGlottis27(customSrc14, preset);
    const isVoicelessTarget =
      Boolean(body.is_voiceless_target ?? preset?.is_voiceless_target) || targetGlot27[5] < 0.08;
    const rawW = sampleCurve(body.knots as MorphKnot[] | undefined, clip.rows27.length, interp, smoothMs);
    const effectiveW = rawW.map((w, i) => (gate && !isVoicelessTarget ? w * clip.voicedGate[i] : w * clip.speechGate[i]));

    const shiftSt = typeof body.f0_shift_semitones === 'number' ? body.f0_shift_semitones : (preset?.f0_shift_semitones ?? 0);
    const targetHz = typeof body.f0_target_hz === 'number' ? body.f0_target_hz : preset?.f0_target_hz ?? null;
    const targetSt = targetHz && clip.medianF0Hz > 20 ? 12 * Math.log2(targetHz / clip.medianF0Hz) : shiftSt;

    const modalPr = 1072.0;
    const targetPr = targetGlot27[0];
    const prModRatio = customSrc14 ? 0.85 : 0.65;
    const morphed = clip.rows27.map((r, i) => {
      const next = [...r];
      const w = effectiveW[i];
      // Multiplicative PR scaling mirrors m33_voice_morph.py and guarantees zero pressure leak into silent frames.
      if (r[18] > 5.0) {
        if (targetPr <= 120.0) {
          const blendPr = w * prModRatio;
          next[18] = Math.max(0, Math.min(1600, (1 - blendPr) * r[18] + blendPr * targetPr));
        } else {
          const prRatio = Math.max(0.15, Math.min(1.85, targetPr / modalPr));
          const prScale = 1.0 + w * (prRatio - 1.0) * prModRatio;
          next[18] = Math.max(0, Math.min(1600, r[18] * prScale));
        }
      }
      for (let k = 1; k < 9; k++) {
        next[18 + k] = r[18 + k] + (targetGlot27[k] - r[18 + k]) * w;
      }
      const f0W = gate ? rawW[i] * clip.voicedGate[i] : rawW[i];
      if (f0Coupling && Math.abs(targetSt) > 1e-3 && f0W > 1e-4 && r[17] > 1.0) {
        next[17] = Math.max(25, Math.min(1200, r[17] * 2 ** ((targetSt * f0W) / 12)));
      }
      return next;
    });

    const [audioB64, baselineB64] = await Promise.all([
      renderRowsToWavBase64(morphed, clip.wavBase64, audioGain, signal),
      clip.baselineCache.get(audioGain) ?? renderRowsToWavBase64(clip.rows27, clip.wavBase64, audioGain, signal),
    ]);
    clip.baselineCache.set(audioGain, baselineB64);

    const out: MixerRender = {
      audio_base64: audioB64,
      rate_hz: 48000,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: preset?.label ?? '发声调制',
      device_effective: 'cpu',
      synth_ms: Math.round(performance.now() - started),
      out_dur_sec: clip.durSec,
      applied_curves: { preset: effectiveW },
      f0_shift_st: f0Coupling ? Number(targetSt.toFixed(2)) : 0,
    };
    return { ok: true, ...out } as unknown as T;
  }

  if (action === 'render_dual') {
    const clipB = requireClip(body.source_id);
    const anchors = body.anchors as readonly { t_a: number; t_b: number }[] | undefined;
    const curves = (body.curves ?? {}) as Record<string, MorphKnot[] | undefined>;
    const deltaGroups = new Set(Array.isArray(body.delta_groups) ? (body.delta_groups as string[]) : []);
    const activeGroups = Object.keys(curves).filter((g) => g in GROUP_ROW_INDICES);
    const sampled: Record<string, number[]> = {};
    for (const g of [...activeGroups, 'speaker']) {
      if (curves[g]) sampled[g] = sampleCurve(curves[g], clip.rows27.length, interp, smoothMs);
    }

    const activeRowsB = clipB.rows27.filter((r) => r[18] > 120);
    const refPoolB = activeRowsB.length ? activeRowsB : clipB.rows27;
    const medianOf = (rows: number[][], col: number): number => {
      const vals = rows.map((r) => r[col]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
      if (!vals.length) return 0;
      const mid = Math.floor(vals.length / 2);
      return vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    };
    const bRef = Array.from({ length: 27 }, (_, col) => medianOf(refPoolB, col));

    const VOICE_ONLY_GROUPS = new Set(['glottis', 'f0_pr']);
    let dualF0ShiftSt = 0;
    const dualF0RefCurve =
      f0Coupling && !activeGroups.includes('f0_pr')
        ? (sampled.speaker ?? sampled.glottis)
        : undefined;
    if (dualF0RefCurve && clip.medianF0Hz > 20 && clipB.medianF0Hz > 20) {
      dualF0ShiftSt = Math.max(-12, Math.min(12, 12 * Math.log2(clipB.medianF0Hz / clip.medianF0Hz)));
    }
    const morphed = clip.rows27.map((rA, i) => {
      const next = [...rA];
      const tA = (i + 0.5) / 50;
      const j = warpFrameIndex(tA, clip.durSec, clipB.durSec, anchors, clipB.rows27.length);
      const rB = clipB.rows27[j];
      for (const g of activeGroups) {
        const wRaw = sampled[g]?.[i] ?? 0;
        const groupGate = VOICE_ONLY_GROUPS.has(g) ? clip.voicedGate[i] : clip.speechGate[i];
        const w = gate ? wRaw * groupGate : wRaw;
        const isDelta = deltaGroups.has(g);
        for (const col of GROUP_ROW_INDICES[g]) {
          if (col === 18 && rA[18] <= 5.0) continue;
          if (col === 17) {
            if (rA[17] <= 1.0 || rB[17] <= 1.0) continue;
            if (isDelta) {
              const rawTarget = rA[17] + (rB[17] - bRef[17]);
              const targetVal = Math.max(20, Math.min(1200, rawTarget));
              next[17] = rA[17] + (targetVal - rA[17]) * w;
            } else {
              const logBlend = (1 - w) * Math.log(rA[17]) + w * Math.log(rB[17]);
              next[17] = Math.max(20, Math.min(1200, Math.exp(logBlend)));
            }
            continue;
          }
          const [lo, hi] = M27_LIMITS[col];
          const rawTarget = isDelta ? rA[col] + (rB[col] - bRef[col]) : rB[col];
          const targetVal = isDelta ? Math.max(lo, Math.min(hi, rawTarget)) : rawTarget;
          next[col] = rA[col] + (targetVal - rA[col]) * w;
        }
      }
      if (dualF0RefCurve && Math.abs(dualF0ShiftSt) > 1e-3 && next[17] > 1.0) {
        const f0W = gate ? dualF0RefCurve[i] * clip.voicedGate[i] : dualF0RefCurve[i];
        if (f0W > 1e-4) {
          next[17] = Math.max(20, Math.min(1200, next[17] * 2 ** ((dualF0ShiftSt * f0W) / 12)));
        }
      }
      if (deltaGroups.has('larynx')) {
        // Keep H(x,y) within bounds
        next[0] = Math.max(0, Math.min(1, next[0]));
        next[1] = Math.max(-6, Math.min(-3.5, next[1]));
      }
      return next;
    });

    const spkCurve = sampled.speaker;
    const meanSpkW = spkCurve?.length ? spkCurve.reduce((s, v) => s + v, 0) / spkCurve.length : 0;
    const spkWav = meanSpkW >= 0.5 ? clipB.wavBase64 : clip.wavBase64;
    const [audioB64, baselineB64] = await Promise.all([
      renderRowsToWavBase64(morphed, spkWav, audioGain, signal),
      clip.baselineCache.get(audioGain) ?? renderRowsToWavBase64(clip.rows27, clip.wavBase64, audioGain, signal),
    ]);
    clip.baselineCache.set(audioGain, baselineB64);

    const alignInfo: MixerAlignInfo = {
      mode: anchors?.length ? 'textgrid' : 'linear',
      num_anchors: anchors?.length ?? 0,
      frames_a: clip.rows27.length,
      frames_b: clipB.rows27.length,
    };
    const out: MixerRender = {
      audio_base64: audioB64,
      rate_hz: 48000,
      baseline_audio_base64: baselineB64,
      baseline_rate_hz: 48000,
      label: '双人器官混合',
      device_effective: 'cpu',
      synth_ms: Math.round(performance.now() - started),
      out_dur_sec: clip.durSec,
      applied_curves: sampled,
      f0_shift_st: Number(dualF0ShiftSt.toFixed(2)),
      align_mode: anchors?.length ? 'textgrid' : 'linear',
      align_info: alignInfo,
    };
    return { ok: true, ...out } as unknown as T;
  }

  throw new Error(`不支持的浏览器发声调音台操作：${String(action)}`);
}

export { ANALYSIS_HOP_SAMPLES };

import { SAMPLE_RATE_HZ, type GlottisM27Params } from '@vocalcut/core';
import { defaultVtlTransport, type SynthesisGainMode } from '@vocalcut/model-adapters';
import { DEFAULT_TRACT_EXTRAS, type TractPoseExtras } from '@/data/ptb-ipa-presets';
import type { VoiceRenderMode } from '@/data/voice-renderer';

export type TractAuditionMode = 'V' | 'Ca' | 'aCa';

export interface TractAuditionPayloadOptions {
  mode: TractAuditionMode;
  synthMode: VoiceRenderMode;
  speaker: string;
  targetPose19: readonly number[];
  carrierPose19: readonly number[];
  targetExtras?: TractPoseExtras;
  carrierExtras?: TractPoseExtras;
  glottis: GlottisM27Params;
  voiced: boolean;
  audioGain: SynthesisGainMode;
  speakerWavBase64?: string | null;
  neuralBaseF0Hz?: number | null;
}

export interface LiveTractSnapshot {
  speaker: string;
  params19: number[];
  extras: TractPoseExtras;
  glottis: GlottisM27Params;
  voiced: boolean;
  audioGain: SynthesisGainMode;
}

export interface LiveTractPlayerOptions {
  getSnapshot: () => LiveTractSnapshot;
  onStateChange?: (active: boolean) => void;
  onError?: (message: string) => void;
}

export interface LiveTractPlayer {
  start: () => Promise<boolean>;
  stop: () => void;
  isActive: () => boolean;
}

const STEP_HZ = 200;
const STEP_MS = 1000 / STEP_HZ; // 5 ms
const STEP_SAMPLES = SAMPLE_RATE_HZ / STEP_HZ; // 240 samples @ 48 kHz
const LIVE_PULL_BLOCKS = 5; // 5 * 960 = 4800 samples = 100 ms @ 48 kHz per pull
const LIVE_BASE_LEAD_SEC = 0.28;
const LIVE_MAX_LEAD_SEC = 0.6;
const LIVE_MIN_DELAY_MS = 8;
const LIVE_UNDERRUN_FADE_SEC = 0.008;

function raisedCosine(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return 0.5 * (1 - Math.cos(Math.PI * t));
}

function lerpArray(a: readonly number[], b: readonly number[], weight: number): number[] {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 0) return [...a];
  if (w >= 1) return [...b];
  return a.map((val, idx) => val + w * ((b[idx] ?? val) - val));
}

function lerpScalar(a: number, b: number, weight: number): number {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 0) return a;
  if (w >= 1) return b;
  return a + w * (b - a);
}

export function hasNonDefaultTractExtras(extras?: TractPoseExtras | null): boolean {
  if (!extras) return false;
  if (Math.abs(extras.lip_width - DEFAULT_TRACT_EXTRAS.lip_width) > 1e-6) return true;
  if (Math.abs(extras.larynx_height - DEFAULT_TRACT_EXTRAS.larynx_height) > 1e-6) return true;
  if (extras.manual_root !== DEFAULT_TRACT_EXTRAS.manual_root) return true;
  if (extras.tongue_shape.some((v) => Math.abs(v) > 1e-6)) return true;
  if (extras.lip_shape.some((v) => Math.abs(v) > 1e-6)) return true;
  return false;
}

export function buildAuditionGlottisRow(glottis: GlottisM27Params, voiced: boolean): number[] {
  if (voiced) {
    return [
      glottis.xb_cm,
      glottis.xt_cm,
      glottis.ca_cm2,
      glottis.lag_rad,
      glottis.ra > 0 ? glottis.ra : 1.0,
      glottis.ps,
      glottis.fl,
      glottis.shim,
    ];
  }
  return [
    0.15,
    0.15,
    0.12,
    glottis.lag_rad,
    0.0,
    0.0,
    glottis.fl,
    glottis.shim,
  ];
}

function durationMsForMode(mode: TractAuditionMode): number {
  if (mode === 'V') return 1000;
  if (mode === 'Ca') return 560;
  return 760;
}

function targetPoseWeightAtMs(mode: TractAuditionMode, tMs: number): number {
  if (mode === 'V') return 1;
  if (mode === 'Ca') {
    if (tMs <= 170) return 1;
    if (tMs < 250) return 1 - raisedCosine((tMs - 170) / 80);
    return 0;
  }
  // /aCa/: [a] 0..240 -> transition 240..310 -> C 310..440 -> transition 440..510 -> [a] 510..760
  if (tMs <= 240) return 0;
  if (tMs < 310) return raisedCosine((tMs - 240) / 70);
  if (tMs <= 440) return 1;
  if (tMs < 510) return 1 - raisedCosine((tMs - 440) / 70);
  return 0;
}

function voicingWeightAtMs(mode: TractAuditionMode, tMs: number, targetVoiced: boolean): number {
  if (targetVoiced) return 1;
  if (mode === 'V') return 0;
  if (mode === 'Ca') {
    if (tMs < 185) return 0;
    if (tMs < 210) return (tMs - 185) / 25;
    return 1;
  }
  // /aCa/: voiced during both [a] intervals, voiceless during C hold & release burst
  if (tMs <= 275) return 1;
  if (tMs < 295) return 1 - (tMs - 275) / 20;
  if (tMs <= 455) return 0;
  if (tMs < 480) return (tMs - 455) / 25;
  return 1;
}

function pressureEnvelopeAtMs(tMs: number, durationMs: number): number {
  const attackMs = 45;
  const releaseMs = 65;
  if (tMs < attackMs) {
    return Math.max(0.12, tMs / attackMs);
  }
  const remainMs = durationMs - tMs;
  if (remainMs < releaseMs) {
    return Math.max(0.05, remainMs / releaseMs);
  }
  return 1;
}

export function buildTractAuditionPayload(opts: TractAuditionPayloadOptions): Record<string, unknown> {
  const durationMs = durationMsForMode(opts.mode);
  const frameCount = Math.round(durationMs / STEP_MS);
  const sampleCount = frameCount * STEP_SAMPLES;
  const targetExtras = opts.targetExtras ?? DEFAULT_TRACT_EXTRAS;
  const carrierExtras = opts.carrierExtras ?? DEFAULT_TRACT_EXTRAS;

  const baseF0Hz =
    opts.synthMode === 'neural' && opts.neuralBaseF0Hz && opts.neuralBaseF0Hz > 0
      ? opts.neuralBaseF0Hz
      : opts.glottis.f0_hz;
  const basePressurePa = opts.glottis.pr_pa > 0 ? opts.glottis.pr_pa : 800;
  const dropHz = Math.min(0.05 * baseF0Hz, Math.max(0, baseF0Hz - 60));

  const voicedGlottis = buildAuditionGlottisRow(opts.glottis, true);
  const voicelessGlottis = buildAuditionGlottisRow(opts.glottis, false);

  const f0Hz: number[] = [];
  const pressurePa: number[] = [];
  const tractFrames: number[][] = [];
  const glottisFrames: number[][] = [];
  const lipWidthFrames: number[] = [];
  const larynxHeightFrames: number[] = [];
  const tongueShapeFrames: number[][] = [];
  const lipShapeFrames: number[][] = [];
  const manualRootFrames: boolean[] = [];

  for (let i = 0; i < frameCount; i++) {
    const tMs = i * STEP_MS;
    const u = i / Math.max(1, frameCount - 1);
    const targetW = targetPoseWeightAtMs(opts.mode, tMs);
    const voiceW = voicingWeightAtMs(opts.mode, tMs, opts.voiced);
    const prEnv = pressureEnvelopeAtMs(tMs, durationMs);

    f0Hz.push(Number((baseF0Hz - dropHz * u).toFixed(2)));
    pressurePa.push(Number((basePressurePa * prEnv).toFixed(1)));
    tractFrames.push(lerpArray(opts.carrierPose19, opts.targetPose19, targetW));
    glottisFrames.push(lerpArray(voicelessGlottis, voicedGlottis, voiceW));

    if (opts.synthMode === 'physical') {
      lipWidthFrames.push(lerpScalar(carrierExtras.lip_width, targetExtras.lip_width, targetW));
      larynxHeightFrames.push(lerpScalar(carrierExtras.larynx_height, targetExtras.larynx_height, targetW));
      tongueShapeFrames.push(lerpArray(carrierExtras.tongue_shape, targetExtras.tongue_shape, targetW));
      lipShapeFrames.push(lerpArray(carrierExtras.lip_shape, targetExtras.lip_shape, targetW));
      manualRootFrames.push(targetW >= 0.5 ? targetExtras.manual_root : carrierExtras.manual_root);
    }
  }

  const payload: Record<string, unknown> = {
    speaker: opts.speaker,
    step_hz: STEP_HZ,
    sample_count: sampleCount,
    include_geometry: false,
    f0_hz: f0Hz,
    pressure_pa: pressurePa,
    tract_frames: tractFrames,
    glottis_frames: glottisFrames,
    shimmer: opts.glottis.shim,
    flutter: opts.glottis.fl,
    synth_mode: opts.synthMode,
    device: 'cpu',
    audio_gain: opts.audioGain,
  };

  if (opts.synthMode === 'physical') {
    payload.lip_width_frames = lipWidthFrames;
    payload.larynx_height_frames = larynxHeightFrames;
    payload.tongue_shape_frames = tongueShapeFrames;
    payload.lip_shape_frames = lipShapeFrames;
    payload.manual_root_frames = manualRootFrames;
  } else if (opts.speakerWavBase64) {
    payload.speaker_wav_base64 = opts.speakerWavBase64;
  }

  return payload;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodePcmFloat32Le(b64: string): Float32Array<ArrayBuffer> {
  const bytes = decodeBase64ToBytes(b64);
  const count = Math.floor(bytes.byteLength / 4);
  const out = new Float32Array(new ArrayBuffer(count * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 4);
  for (let i = 0; i < count; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

export async function synthesizeTractAuditionAudio(
  payload: Record<string, unknown>,
  audioCtx: AudioContext,
  signal?: AbortSignal,
): Promise<{ ok: true; buffer: AudioBuffer } | { ok: false; hint: string }> {
  const timeoutSignal = AbortSignal.timeout(30_000);
  const mergedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  if (__APP_STATIC_WEB__ && payload.synth_mode === 'neural') {
    const { synthesizeBrowserDense } = await import('@/data/browser-synthesis');
    const { buffer } = await synthesizeBrowserDense(payload, audioCtx, mergedSignal);
    return { ok: true, buffer };
  }
  const res = await defaultVtlTransport.requestSynthesizeRaw(payload, { signal: mergedSignal });
  if (!res.ok) {
    return { ok: false, hint: res.error.hint || '声道构型试听合成失败' };
  }

  let wavBuffer: ArrayBuffer | null = null;
  if (res.value.kind === 'audio') {
    wavBuffer = res.value.buffer;
  } else {
    const json = res.value.data as { wav_base64?: string; hint?: string; error?: { hint?: string } };
    if (typeof json.wav_base64 === 'string' && json.wav_base64.length > 0) {
      const bytes = decodeBase64ToBytes(json.wav_base64);
      wavBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    } else {
      return { ok: false, hint: json.error?.hint ?? json.hint ?? '本地引擎未返回可播放的音频' };
    }
  }

  const decoded = await audioCtx.decodeAudioData(wavBuffer.slice(0));
  return { ok: true, buffer: decoded };
}

export function createLiveTractPlayer(opts: LiveTractPlayerOptions): LiveTractPlayer {
  let active = false;
  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let scheduledNodes: AudioBufferSourceNode[] = [];
  let abortCtrl: AbortController | null = null;
  let loopTimer: number | null = null;
  let nextPlayTime = 0;
  let isFirstPull = true;
  let sessionId = 0;
  let smoothedRttSec = 0.04;

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx({ sampleRate: SAMPLE_RATE_HZ });
    }
    return audioCtx;
  }

  function stop(): void {
    const wasActive = active;
    active = false;
    sessionId++;
    if (loopTimer !== null) {
      window.clearTimeout(loopTimer);
      loopTimer = null;
    }
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    const ctx = audioCtx;
    const gain = masterGain;
    const nodes = scheduledNodes;
    scheduledNodes = [];
    masterGain = null;

    if (ctx && gain) {
      const now = ctx.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.015);
      } catch {
        // Ignore fade errors when context is already closed.
      }
      window.setTimeout(() => {
        for (const node of nodes) {
          try {
            node.stop();
            node.disconnect();
          } catch {
            // Node already ended.
          }
        }
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
      }, 24);
    } else {
      for (const node of nodes) {
        try {
          node.stop();
          node.disconnect();
        } catch {
          // Node already ended.
        }
      }
    }

    if (wasActive) {
      opts.onStateChange?.(false);
    }
  }

  async function pullLoop(currentSession: number): Promise<void> {
    if (!active || currentSession !== sessionId) return;
    const ctx = audioCtx;
    const gain = masterGain;
    if (!ctx || !gain) {
      stop();
      return;
    }

    const snap = opts.getSnapshot();
    const prPa = snap.glottis.pr_pa > 0 ? snap.glottis.pr_pa : 800;
    const glottisRow = buildAuditionGlottisRow(snap.glottis, snap.voiced);
    const reqBody = {
      speaker: snap.speaker,
      reset: isFirstPull,
      blocks: LIVE_PULL_BLOCKS,
      params: snap.params19,
      f0_hz: snap.glottis.f0_hz,
      pressure_pa: prPa,
      lip_width: snap.extras.lip_width,
      larynx_height: snap.extras.larynx_height,
      manual_root: snap.extras.manual_root,
      tongue_shape: snap.extras.tongue_shape,
      lip_shape: snap.extras.lip_shape,
      glottis: glottisRow,
      audio_gain: snap.audioGain,
    };

    const ctrl = new AbortController();
    abortCtrl = ctrl;

    try {
      const pullStartedAt = performance.now();
      const pullRes = await defaultVtlTransport.requestLivePull(reqBody, {
        signal: ctrl.signal,
        timeoutMs: __APP_STATIC_WEB__ && isFirstPull ? 60_000 : 5000,
      });
      if (!active || currentSession !== sessionId) return;
      const rttSec = (performance.now() - pullStartedAt) / 1000;
      smoothedRttSec = smoothedRttSec * 0.7 + rttSec * 0.3;
      if (!pullRes.ok || typeof pullRes.value.pcm_f32_b64 !== 'string') {
        const hint = !pullRes.ok
          ? (pullRes.error.hint || 'VTL 2.4 实时持续发声请求失败')
          : 'VTL 2.4 实时持续发声未返回音频数据';
        stop();
        opts.onError?.(hint);
        return;
      }

      const prefill = __APP_STATIC_WEB__ && isFirstPull;
      isFirstPull = false;
      const pcm = decodePcmFloat32Le(pullRes.value.pcm_f32_b64);
      if (pcm.length > 0 && active && currentSession === sessionId) {
        const sr = typeof pullRes.value.sample_rate_hz === 'number' && pullRes.value.sample_rate_hz > 0
          ? pullRes.value.sample_rate_hz
          : SAMPLE_RATE_HZ;
        const buf = ctx.createBuffer(1, pcm.length, sr);
        buf.copyToChannel(pcm, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const now = ctx.currentTime;
        const underrun = !prefill && nextPlayTime < now + 0.004;
        const startAt = prefill ? Math.max(nextPlayTime, now + LIVE_BASE_LEAD_SEC)
          : underrun ? now + 0.02 : nextPlayTime;
        if (underrun) {
          // The previous chunk already ran dry: fade this chunk in so the seam is a soft re-entry instead of a click.
          const seam = ctx.createGain();
          seam.gain.setValueAtTime(0, startAt);
          seam.gain.linearRampToValueAtTime(1, startAt + LIVE_UNDERRUN_FADE_SEC);
          src.connect(seam);
          seam.connect(gain);
          src.onended = () => {
            try { seam.disconnect(); } catch { /* already disconnected */ }
          };
        } else {
          src.connect(gain);
        }
        src.start(startAt);
        nextPlayTime = startAt + buf.duration;
        scheduledNodes.push(src);
        const prevEnded = src.onended;
        src.onended = (ev) => {
          const idx = scheduledNodes.indexOf(src);
          if (idx >= 0) scheduledNodes.splice(idx, 1);
          if (typeof prevEnded === 'function') prevEnded.call(src, ev);
        };
      }

      const targetLeadSec = Math.min(LIVE_MAX_LEAD_SEC, Math.max(LIVE_BASE_LEAD_SEC, smoothedRttSec * 3));
      const leadSec = nextPlayTime - ctx.currentTime;
      const waitMs = Math.max(LIVE_MIN_DELAY_MS, Math.round((leadSec - targetLeadSec) * 1000));
      loopTimer = window.setTimeout(() => {
        loopTimer = null;
        void pullLoop(currentSession);
      }, waitMs);
    } catch (err) {
      if (!active || currentSession !== sessionId) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      stop();
      opts.onError?.(err instanceof Error ? err.message : 'VTL 2.4 实时持续发声中断');
    }
  }

  async function start(): Promise<boolean> {
    if (active) return true;
    const ctx = ensureContext();
    if (!ctx) {
      opts.onError?.('当前浏览器环境不支持 Web Audio 播放');
      return false;
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        opts.onError?.('无法激活音频输出设备');
        return false;
      }
    }
    const currentSession = ++sessionId;
    active = true;
    isFirstPull = true;
    smoothedRttSec = 0.04;
    nextPlayTime = ctx.currentTime + LIVE_BASE_LEAD_SEC;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(1, ctx.currentTime);
    gain.connect(ctx.destination);
    masterGain = gain;
    opts.onStateChange?.(true);
    void pullLoop(currentSession);
    return true;
  }

  return {
    start,
    stop,
    isActive: () => active,
  };
}

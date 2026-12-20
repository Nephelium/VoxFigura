import type { SpectrogramBandwidthMode, SpectrogramMaxHz } from './timeline-tracks';

export interface PraatSpectrogramSliceOptions {
  /** Pre-emphasized mono PCM samples. */
  pcm: Float32Array;
  sampleRate: number;
  /** Audio buffer duration in seconds. */
  audioDurationSec: number;
  /** Left edge of the visible canvas in timeline CSS px (`viewLeft`). */
  viewLeftPx: number;
  /** Width of the visible canvas in timeline CSS px (`viewSvgWidth`). */
  viewWidthPx: number;
  /** Timeline horizontal scale in CSS px per second (`pxPerSec`). */
  pxPerSec: number;
  /** Timeline start offset of the audio buffer in seconds (`audioOffsetSmp / 48000`). */
  audioOffsetSec: number;
  /** Output bitmap columns. */
  renderWidth: number;
  /** Output bitmap rows (frequency axis: top = maxHz, bottom = 0 Hz). */
  renderHeight: number;
  mode: SpectrogramBandwidthMode;
  maxHz: SpectrogramMaxHz;
  dynamicRangeDb: number;
  /** Pre-calibrated global peak dB across the audio so horizontal scrolling never flickers. */
  globalPeakDb: number;
}

export interface PraatSpectrogramSliceResult {
  width: number;
  height: number;
  /** Intensity values in [0..255] (`0` = silence/below dynamic range, `255` = peak). */
  levels: Uint8ClampedArray<ArrayBuffer>;
  /** Per-column validity flag (`1` inside audio bounds, `0` outside audio bounds). */
  columnMask: Uint8Array<ArrayBuffer>;
}

const PRAAT_GAUSS_ALPHA = 12;
const PRAAT_PREEMPHASIS_HZ = 50;

export function praatWindowSeconds(mode: SpectrogramBandwidthMode): number {
  return mode === 'narrowband' ? 0.030 : 0.005;
}

/**
 * Exact Praat first-order pre-emphasis (+6 dB/octave above `fromHz`, default 50 Hz).
 */
export function applyPraatPreEmphasis(
  pcm: Float32Array,
  sampleRate: number,
  fromHz = PRAAT_PREEMPHASIS_HZ,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(pcm.length);
  if (pcm.length === 0) return out;
  const alpha = sampleRate > 0 ? Math.exp((-2 * Math.PI * fromHz) / sampleRate) : 0;
  let prev = Number.isFinite(pcm[0]) ? pcm[0] : 0;
  out[0] = prev;
  for (let i = 1; i < pcm.length; i++) {
    const cur = Number.isFinite(pcm[i]) ? pcm[i] : 0;
    out[i] = cur - alpha * prev;
    prev = cur;
  }
  return out;
}

/**
 * Praat truncated Gaussian analysis window (`exp(-12 * u^2)` normalized to zero at endpoints,
 * sidelobes < -120 dB). Length is always odd so the window centers cleanly on `centerSample`.
 */
export function buildPraatGaussianWindow(length: number): Float32Array {
  const n = Math.max(5, length % 2 === 1 ? length : length + 1);
  const win = new Float32Array(n);
  const half = (n - 1) / 2;
  const edge = Math.exp(-PRAAT_GAUSS_ALPHA);
  const denom = 1 - edge;
  for (let i = 0; i < n; i++) {
    const u = (i - half) / half;
    win[i] = (Math.exp(-PRAAT_GAUSS_ALPHA * u * u) - edge) / denom;
  }
  return win;
}

interface FftPlan {
  size: number;
  reverse: Uint32Array;
  cos: Float32Array;
  sin: Float32Array;
  real: Float32Array;
  imag: Float32Array;
}

const fftPlanCache = new Map<number, FftPlan>();

function getFftPlan(size: number): FftPlan {
  const cached = fftPlanCache.get(size);
  if (cached) return cached;
  const half = size >> 1;
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let rev = 0;
    for (let bit = 1; bit < size; bit <<= 1) {
      rev = (rev << 1) | (i & bit ? 1 : 0);
    }
    reverse[i] = rev;
  }
  const cos = new Float32Array(half);
  const sin = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    const angle = (-2 * Math.PI * i) / size;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  const plan: FftPlan = {
    size,
    reverse,
    cos,
    sin,
    real: new Float32Array(size),
    imag: new Float32Array(size),
  };
  fftPlanCache.set(size, plan);
  return plan;
}

function runFftCentered(
  pcm: Float32Array,
  centerSample: number,
  window: Float32Array,
  plan: FftPlan,
): void {
  const { size, reverse, cos, sin, real, imag } = plan;
  real.fill(0);
  imag.fill(0);
  const winLen = window.length;
  const halfWin = (winLen - 1) >> 1;
  const pcmLen = pcm.length;
  for (let i = 0; i < winLen; i++) {
    const idx = centerSample + i - halfWin;
    if (idx >= 0 && idx < pcmLen) {
      real[reverse[i]] = pcm[idx] * window[i];
    }
  }
  for (let span = 2; span <= size; span <<= 1) {
    const halfSpan = span >> 1;
    const step = size / span;
    for (let offset = 0; offset < halfSpan; offset++) {
      const tw = offset * step;
      const c = cos[tw];
      const s = sin[tw];
      for (let i = offset; i < size; i += span) {
        const j = i + halfSpan;
        const xr = real[j] * c - imag[j] * s;
        const xi = real[j] * s + imag[j] * c;
        real[j] = real[i] - xr;
        imag[j] = imag[i] - xi;
        real[i] += xr;
        imag[i] += xi;
      }
    }
  }
}

export function resolvePraatWindowAndFft(sampleRate: number, mode: SpectrogramBandwidthMode): {
  window: Float32Array;
  nfft: number;
  normFactor: number;
} {
  const physicalDurationSec = 2 * praatWindowSeconds(mode);
  const rawLen = Math.max(5, Math.round(physicalDurationSec * sampleRate));
  const winLen = rawLen % 2 === 1 ? rawLen : rawLen + 1;
  const window = buildPraatGaussianWindow(winLen);
  let nfft = 512;
  while (nfft < winLen) nfft <<= 1;
  let winSum = 0;
  for (let i = 0; i < window.length; i++) winSum += window[i];
  const normFactor = winSum > 1e-9 ? 2 / winSum : 1;
  return { window, nfft, normFactor };
}

/**
 * Map a spectrogram canvas column index `[0 .. renderWidth - 1]` to exact audio buffer time (seconds).
 * Matches ResearchTimeline's `smpToX` / `--view-left` coordinate frame to < 0.5 px.
 */
export function spectrogramColumnTimeSec(opts: {
  col: number;
  renderWidth: number;
  viewLeftPx: number;
  viewWidthPx: number;
  pxPerSec: number;
  audioOffsetSec: number;
}): number {
  const timelineX = opts.viewLeftPx + ((opts.col + 0.5) / opts.renderWidth) * opts.viewWidthPx;
  return timelineX / opts.pxPerSec - opts.audioOffsetSec;
}

/**
 * Calibrate a stable global reference peak dB across the whole pre-emphasized audio clip
 * so horizontal panning never causes contrast flicker.
 */
export function estimatePraatGlobalPeakDb(
  pcm: Float32Array,
  sampleRate: number,
  mode: SpectrogramBandwidthMode,
  maxHz: SpectrogramMaxHz,
): number {
  if (pcm.length < 8 || sampleRate <= 0) return -12;
  const { window, nfft, normFactor } = resolvePraatWindowAndFft(sampleRate, mode);
  const plan = getFftPlan(nfft);
  const nyquist = sampleRate * 0.5;
  const effMaxHz = Math.min(maxHz, nyquist);
  const maxBin = Math.min(nfft >> 1, Math.ceil((effMaxHz * nfft) / sampleRate));
  const probes = Math.min(260, Math.max(24, Math.floor(pcm.length / Math.max(1, window.length >> 1))));
  const peaks: number[] = [];

  for (let p = 0; p < probes; p++) {
    const center = Math.round(((p + 0.5) / probes) * (pcm.length - 1));
    runFftCentered(pcm, center, window, plan);
    let colMaxSq = 0;
    for (let bin = 1; bin <= maxBin; bin++) {
      const pwr = plan.real[bin] * plan.real[bin] + plan.imag[bin] * plan.imag[bin];
      if (pwr > colMaxSq) colMaxSq = pwr;
    }
    const amp = normFactor * Math.sqrt(colMaxSq);
    if (amp > 1e-7) {
      peaks.push(20 * Math.log10(amp));
    }
  }
  if (!peaks.length) return -12;
  peaks.sort((a, b) => a - b);
  const idx = Math.min(peaks.length - 1, Math.floor(peaks.length * 0.99));
  return Math.max(-60, peaks[idx]);
}

/**
 * Compute a viewport-aligned Praat-style spectrogram slice.
 */
export function computePraatSpectrogramSlice(opts: PraatSpectrogramSliceOptions): PraatSpectrogramSliceResult {
  const width = Math.max(1, Math.round(opts.renderWidth));
  const height = Math.max(8, Math.round(opts.renderHeight));
  const levels = new Uint8ClampedArray(width * height);
  const columnMask = new Uint8Array(width);

  if (opts.pcm.length < 8 || opts.sampleRate <= 0 || opts.pxPerSec <= 0 || opts.viewWidthPx <= 0) {
    return { width, height, levels, columnMask };
  }

  const { window, nfft, normFactor } = resolvePraatWindowAndFft(opts.sampleRate, opts.mode);
  const plan = getFftPlan(nfft);
  const halfNfft = nfft >> 1;
  const nyquist = opts.sampleRate * 0.5;
  const effMaxHz = Math.min(opts.maxHz, nyquist);
  const dynamicRange = Math.max(20, opts.dynamicRangeDb);
  const minDb = opts.globalPeakDb - dynamicRange;
  const invRange = 1 / dynamicRange;

  // Precompute fractional FFT bin coordinates for each output pixel row (top = maxHz, bottom = 0 Hz)
  const rowBinLo = new Int32Array(height);
  const rowBinHi = new Int32Array(height);
  const rowFrac = new Float32Array(height);
  const rowValid = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const freqHz = ((height - 1 - y) / Math.max(1, height - 1)) * opts.maxHz;
    if (freqHz > effMaxHz + 1e-3) {
      rowValid[y] = 0;
      continue;
    }
    rowValid[y] = 1;
    const binF = Math.max(0, Math.min(halfNfft, (freqHz * nfft) / opts.sampleRate));
    const lo = Math.floor(binF);
    const hi = Math.min(halfNfft, lo + 1);
    rowBinLo[y] = lo;
    rowBinHi[y] = hi;
    rowFrac[y] = binF - lo;
  }

  for (let x = 0; x < width; x++) {
    const audioSec = spectrogramColumnTimeSec({
      col: x,
      renderWidth: width,
      viewLeftPx: opts.viewLeftPx,
      viewWidthPx: opts.viewWidthPx,
      pxPerSec: opts.pxPerSec,
      audioOffsetSec: opts.audioOffsetSec,
    });
    if (audioSec < 0 || audioSec > opts.audioDurationSec) {
      columnMask[x] = 0;
      continue;
    }
    columnMask[x] = 1;
    const centerSample = Math.round(audioSec * opts.sampleRate);
    runFftCentered(opts.pcm, centerSample, window, plan);

    for (let y = 0; y < height; y++) {
      if (!rowValid[y]) continue;
      const lo = rowBinLo[y];
      const hi = rowBinHi[y];
      const f = rowFrac[y];
      const pLo = plan.real[lo] * plan.real[lo] + plan.imag[lo] * plan.imag[lo];
      const pHi = plan.real[hi] * plan.real[hi] + plan.imag[hi] * plan.imag[hi];
      const power = pLo + (pHi - pLo) * f;
      const amp = normFactor * Math.sqrt(Math.max(0, power));
      const db = 20 * Math.log10(Math.max(amp, 1e-8));
      const norm = Math.max(0, Math.min(1, (db - minDb) * invRange));
      levels[y * width + x] = Math.round(norm * 255);
    }
  }

  return { width, height, levels, columnMask };
}

/**
 * Paint Praat monochrome grayscale levels onto an RGBA pixel buffer.
 * Light theme: classic Praat crisp white background -> deep black ink.
 * Dark theme: deep dark ground -> crisp luminous silver-white energy.
 */
export function fillPraatSpectrogramRgba(
  rgba: Uint8ClampedArray,
  levels: Uint8ClampedArray,
  columnMask: Uint8Array,
  width: number,
  height: number,
  darkMode: boolean,
): void {
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      const p = idx * 4;
      if (!columnMask[x]) {
        rgba[p] = 0;
        rgba[p + 1] = 0;
        rgba[p + 2] = 0;
        rgba[p + 3] = 0;
        continue;
      }
      const raw = levels[idx] / 255;
      if (darkMode) {
        const e = raw ** 0.92;
        rgba[p] = Math.round(18 + 220 * e);
        rgba[p + 1] = Math.round(22 + 222 * e);
        rgba[p + 2] = Math.round(28 + 224 * e);
        rgba[p + 3] = 255;
      } else {
        // Classic Praat white-to-black spectrogram ink
        const e = raw ** 1.08;
        const ink = Math.round(255 - 242 * e);
        rgba[p] = ink;
        rgba[p + 1] = ink;
        rgba[p + 2] = Math.min(255, ink + 2);
        rgba[p + 3] = 255;
      }
    }
  }
}

export function spectrogramFrequencyTicks(maxHz: SpectrogramMaxHz, heightPx: number): number[] {
  const step = maxHz === 5000 ? 1000 : maxHz === 8000 ? 2000 : 3000;
  const dense: number[] = [];
  for (let hz = 0; hz <= maxHz; hz += step) dense.push(hz);
  if (heightPx >= 84) return dense;
  // Compact height: keep 0, mid, and max so labels never overlap
  return [0, Math.round(maxHz / 2 / 500) * 500, maxHz];
}

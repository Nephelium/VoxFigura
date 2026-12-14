/**
 * Unified Semantic Command Bus, RFC 6902 JSON Patch Engine,
 * Optimistic Concurrency (`base_revision`), Transactions & UndoRedoStack.
 *
 * Guarantees byte-for-byte deterministic undo/redo across UI drags,
 * keyboard shortcuts, scripts, and AI proposal transactions.
 */

import {
  PRESSURE_LIMIT_PA,
  SAMPLE_RATE_HZ,
  assertInRange,
  assertValidF0Hz,
  checkRange,
  fail,
  ok,
  outOfRange,
  type Clip,
  type CoreErrorDetail,
  type F0PinPoint,
  type F0ResidualPoint,
  type OrganScope,
  type PerturbationConfig,
  type PhonationAnchor,
  type PhonationRegime,
  type PressurePoint,
  type QtaTargetCandidate,
  type Result,
  type StopTiming,
  type SubtitleStyleConfig,
  type Syllable,
  type TractDelta,
  type TractParamName,
  type VcProject,
  type VibratoConfig,
  type VisualLayer,
  type VisualLayerKeyframe,
} from './types';
import { isPhonationRegime, validateGlottisM27, validateVoqsAnchor } from './phonation';
import { retime } from './retime';
import { STOP_RIGID_FLOOR } from './scheduler';

export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

export const TRACT_PARAM_LIMITS: Record<TractParamName, [number, number]> = {
  HX: [0.0, 1.0],
  HY: [-6.0, -3.5],
  JX: [-0.5, 0.0],
  JA: [-7.0, 0.0],
  LP: [-1.0, 1.0],
  LD: [-2.0, 4.0],
  VS: [0.0, 1.0],
  VO: [-0.1, 1.5],
  TCX: [-3.0, 4.0],
  TCY: [-3.0, 1.0],
  TTX: [1.5, 7.5],
  TTY: [-3.0, 2.5],
  TBX: [-3.0, 6.5],
  TBY: [-3.0, 5.0],
  TRX: [-4.0, 2.0],
  TRY: [-6.0, 0.0],
  TS1: [0.0, 1.0],
  TS2: [0.0, 1.0],
  TS3: [-1.0, 1.0],
};

export interface CommandInput<A = Record<string, unknown>> {
  op: string;
  base_revision?: number;
  args: A;
  actor?: 'user' | 'ai' | 'script' | 'plugin';
}

export interface DirtyRanges {
  audio: Array<[string, number, number]>; // [clip_id, start_smp, end_smp]
  video: [number, number];                // [start_frame, end_frame]
}

export interface CommandExecutionResult {
  ok: true;
  revision: number;
  patch: JsonPatchOp[];
  inverse: JsonPatchOp[];
  dirty: DirtyRanges;
  warnings: Array<{ code: string; at?: string; message: string }>;
}

export type CommandOutcome = CommandExecutionResult | { ok: false; error: CoreErrorDetail };

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function escapePointer(seg: string): string {
  return seg.replaceAll('~', '~0').replaceAll('/', '~1');
}

function unescapePointer(seg: string): string {
  return seg.replaceAll('~1', '/').replaceAll('~0', '~');
}

function parsePointer(path: string): string[] {
  if (path === '') return [];
  if (!path.startsWith('/')) throw new Error(`Invalid JSON Pointer: ${path}`);
  return path.slice(1).split('/').map(unescapePointer);
}

const FORBIDDEN_PATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertSafePatchKey(key: string): void {
  if (FORBIDDEN_PATCH_KEYS.has(key)) {
    throw new Error(`Forbidden JSON Patch key: ${key}`);
  }
}

function assertSafeId(field: string, id: unknown): Result<string> {
  if (typeof id !== 'string' || !id.trim() || FORBIDDEN_PATCH_KEYS.has(id)) {
    return fail({ code: 'validation_error', field, value: id, hint: `非法的对象标识符 ${String(id)}` });
  }
  return ok(id);
}

function assertNumberInRange(
  field: string,
  value: unknown,
  min: number,
  max: number,
  unit: string,
  hint?: string,
): Result<number> {
  if (typeof value !== 'number') {
    return outOfRange(field, value as number, min, max, unit, hint);
  }
  return assertInRange(field, value, min, max, unit, hint);
}

function parseArrayIndex(raw: string, length: number, allowEnd: boolean = false): number {
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) {
    throw new Error(`Invalid array index in JSON Patch: ${raw}`);
  }
  const idx = Number(raw);
  const max = allowEnd ? length : length - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx > max) {
    throw new Error(`Array index out of bounds in JSON Patch: ${raw}`);
  }
  return idx;
}

/**
 * Apply RFC 6902 JSON Patch operations (`add` | `remove` | `replace`) immutably.
 */
export function applyJsonPatch<T>(doc: T, ops: readonly JsonPatchOp[]): T {
  let root: unknown = cloneJson(doc);
  for (const op of ops) {
    const parts = parsePointer(op.path);
    if (parts.length === 0) {
      if (op.op === 'replace' || op.op === 'add') {
        root = cloneJson(op.value);
      }
      continue;
    }
    for (const part of parts) assertSafePatchKey(part);
    let parent: unknown = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(k, parent.length);
        parent = parent[idx];
      } else if (parent && typeof parent === 'object') {
        if (!Object.prototype.hasOwnProperty.call(parent, k)) {
          throw new Error(`Missing container at ${parts.slice(0, i + 1).join('/')}`);
        }
        parent = (parent as Record<string, unknown>)[k];
      } else {
        throw new Error(`Missing container at ${parts.slice(0, i + 1).join('/')}`);
      }
    }
    const last = parts[parts.length - 1];
    if (Array.isArray(parent)) {
      if (op.op === 'add') {
        if (last === '-') {
          parent.push(cloneJson(op.value));
        } else {
          parent.splice(parseArrayIndex(last, parent.length, true), 0, cloneJson(op.value));
        }
      } else if (op.op === 'remove') {
        parent.splice(parseArrayIndex(last, parent.length), 1);
      } else if (op.op === 'replace') {
        parent[parseArrayIndex(last, parent.length)] = cloneJson(op.value);
      }
    } else if (parent && typeof parent === 'object') {
      const rec = parent as Record<string, unknown>;
      if (op.op === 'add' || op.op === 'replace') {
        rec[last] = cloneJson(op.value);
      } else if (op.op === 'remove') {
        delete rec[last];
      }
    }
  }
  return root as T;
}

/**
 * Generate reversible RFC 6902 forward `patch` and `inverse` between two JSON values.
 */
export function diffJsonPatch(
  before: unknown,
  after: unknown,
  basePath: string = '',
): { patch: JsonPatchOp[]; inverse: JsonPatchOp[] } {
  if (Object.is(before, after)) return { patch: [], inverse: [] };
  if (
    before === null ||
    after === null ||
    typeof before !== 'object' ||
    typeof after !== 'object' ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    return {
      patch: [{ op: 'replace', path: basePath, value: cloneJson(after) }],
      inverse: [{ op: 'replace', path: basePath, value: cloneJson(before) }],
    };
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length === after.length) {
      const patch: JsonPatchOp[] = [];
      const inverse: JsonPatchOp[] = [];
      for (let i = 0; i < before.length; i++) {
        const sub = diffJsonPatch(before[i], after[i], `${basePath}/${i}`);
        patch.push(...sub.patch);
        inverse.push(...sub.inverse);
      }
      return { patch, inverse };
    }
    return {
      patch: [{ op: 'replace', path: basePath, value: cloneJson(after) }],
      inverse: [{ op: 'replace', path: basePath, value: cloneJson(before) }],
    };
  }

  const bObj = before as Record<string, unknown>;
  const aObj = after as Record<string, unknown>;
  const patch: JsonPatchOp[] = [];
  const inverse: JsonPatchOp[] = [];

  for (const key of Object.keys(bObj)) {
    const p = `${basePath}/${escapePointer(key)}`;
    if (!(key in aObj) || aObj[key] === undefined) {
      if (bObj[key] !== undefined) {
        patch.push({ op: 'remove', path: p });
        inverse.push({ op: 'add', path: p, value: cloneJson(bObj[key]) });
      }
    } else {
      const sub = diffJsonPatch(bObj[key], aObj[key], p);
      patch.push(...sub.patch);
      inverse.push(...sub.inverse);
    }
  }
  for (const key of Object.keys(aObj)) {
    if (aObj[key] === undefined) continue;
    if (!(key in bObj) || bObj[key] === undefined) {
      const p = `${basePath}/${escapePointer(key)}`;
      patch.push({ op: 'add', path: p, value: cloneJson(aObj[key]) });
      inverse.push({ op: 'remove', path: p });
    }
  }
  return { patch, inverse };
}

function findSyllableOwner(project: VcProject, syllableId: string): { clip: Clip; syllable: Syllable } | null {
  for (const cid of project.clip_order) {
    const clip = project.clips[cid];
    if (clip && clip.syllables[syllableId]) {
      return { clip, syllable: clip.syllables[syllableId] };
    }
  }
  return null;
}

function validateTractDelta(delta: TractDelta): Result<TractDelta> {
  for (const [k, v] of Object.entries(delta)) {
    if (v === undefined) continue;
    const lim = TRACT_PARAM_LIMITS[k as TractParamName];
    if (!lim) {
      return fail({
        code: 'validation_error',
        field: `delta.${k}`,
        value: k,
        allowed: Object.keys(TRACT_PARAM_LIMITS),
        hint: `未知的声道参数 ${k}`,
      });
    }
    const span = lim[1] - lim[0];
    const r = assertInRange(`delta.${k}`, v, -span, span, 'param_delta');
    if (!r.ok) return r;
  }
  return ok(delta);
}

function emptyDirty(): DirtyRanges {
  return { audio: [], video: [0, 0] };
}

function dirtyFromSpan(clipId: string, startSmp: number, endSmp: number, fps: number): DirtyRanges {
  const f0 = Math.max(0, Math.floor((startSmp / SAMPLE_RATE_HZ) * fps));
  const f1 = Math.max(f0, Math.ceil((endSmp / SAMPLE_RATE_HZ) * fps));
  return {
    audio: [[clipId, startSmp, endSmp]],
    video: [f0, f1],
  };
}

export interface UndoEntry {
  id: string;
  label: string;
  actor: 'user' | 'ai' | 'script' | 'plugin';
  revision_before: number;
  revision_after: number;
  patch: JsonPatchOp[];
  inverse: JsonPatchOp[];
  commands: CommandInput[];
  timestamp_ms: number;
}

export interface ProposalPreview {
  id: string;
  base_revision: number;
  commands: CommandInput[];
  patches: JsonPatchOp[];
  inverse: JsonPatchOp[];
  dirty: DirtyRanges;
  warnings: Array<{ code: string; at?: string; message: string }>;
  before_project: VcProject;
  after_project: VcProject;
  summary: string[];
}

export class UndoRedoStack {
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private maxDepth: number;

  constructor(maxDepth: number = 200) {
    this.maxDepth = maxDepth;
  }

  push(entry: UndoEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  popUndo(): UndoEntry | undefined {
    const entry = this.undoStack.pop();
    if (entry) this.redoStack.push(entry);
    return entry;
  }

  popRedo(): UndoEntry | undefined {
    const entry = this.redoStack.pop();
    if (entry) this.undoStack.push(entry);
    return entry;
  }

  getHistory(): readonly UndoEntry[] {
    return this.undoStack;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

/**
 * Pure semantic executor on a project clone. Does NOT mutate `project` directly.
 */
export function applySemanticCommand(
  project: VcProject,
  cmd: CommandInput,
): { ok: true; next: VcProject; result: CommandExecutionResult } | { ok: false; error: CoreErrorDetail } {
  if (cmd.base_revision !== undefined && cmd.base_revision !== project.revision) {
    return fail({
      code: 'conflict',
      field: 'base_revision',
      value: cmd.base_revision,
      hint: `工程版本已更新（期望 revision=${cmd.base_revision}，当前 revision=${project.revision}），请重新读取最新状态后再提交`,
    });
  }

  const next = cloneJson(project);
  const warnings: Array<{ code: string; at?: string; message: string }> = [];
  let dirty = emptyDirty();
  const args = (cmd.args ?? {}) as Record<string, unknown>;
  const fps = next.settings.fps || 60;

  switch (cmd.op) {
    case 'artic.set_pose':
    case 'artic.set_pose_delta': {
      const sylId = String(args.syllable ?? args.syllable_id ?? '');
      const segIdx = Number(args.seg ?? args.seg_index ?? 0);
      const owner = findSyllableOwner(next, sylId);
      if (!owner) {
        return fail({ code: 'not_found', field: 'syllable', value: sylId, hint: `未找到音节 ${sylId}` });
      }
      if (!Number.isInteger(segIdx) || segIdx < 0 || segIdx >= owner.syllable.segments.length) {
        return fail({
          code: 'out_of_range',
          field: 'seg',
          value: segIdx,
          allowed: { min: 0, max: Math.max(0, owner.syllable.segments.length - 1), unit: 'index' },
          hint: `音段下标越界`,
        });
      }
      if (cmd.op === 'artic.set_pose' && Array.isArray(args.params)) {
        const params = args.params as number[];
        if (params.length !== 19) {
          return fail({ code: 'validation_error', field: 'params', hint: 'params 必须为 19 维声道参数数组' });
        }
        const names = Object.keys(TRACT_PARAM_LIMITS) as TractParamName[];
        for (let i = 0; i < 19; i++) {
          const [lo, hi] = TRACT_PARAM_LIMITS[names[i]];
          const chk = assertInRange(`params[${names[i]}]`, params[i], lo, hi, 'vtl');
          if (!chk.ok) return chk;
        }
        owner.syllable.segments[segIdx].params = [...params];
      } else {
        const delta = (args.delta ?? {}) as TractDelta;
        const dRes = validateTractDelta(delta);
        if (!dRes.ok) return dRes;
        const scope = Array.isArray(args.scope) ? (args.scope as OrganScope[]) : undefined;
        owner.syllable.overrides.poses.push({
          seg_index: segIdx,
          seg_id: owner.syllable.segments[segIdx].id,
          delta: cloneJson(delta),
          ...(scope ? { scope } : {}),
        });
      }
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'artic.set_stop_timing': {
      const sylId = String(args.syllable ?? args.syllable_id ?? '');
      const rawSeg = args.seg ?? args.seg_index ?? 0;
      const segIdx = typeof rawSeg === 'number' && Number.isInteger(rawSeg) ? rawSeg : -1;
      const owner = findSyllableOwner(next, sylId);
      if (!owner) {
        return fail({ code: 'not_found', field: 'syllable', value: sylId, hint: `未找到音节 ${sylId}` });
      }
      const seg = owner.syllable.segments[segIdx];
      if (!seg) {
        return fail({ code: 'not_found', field: 'seg', value: rawSeg, hint: `未找到音段 ${String(rawSeg)}` });
      }
      const cChk = assertNumberInRange('closure_ms', args.closure_ms ?? seg.stop_timing?.closure_ms ?? 50, STOP_RIGID_FLOOR.closure_ms, 2999, 'ms');
      if (!cChk.ok) return cChk;
      const rChk = assertNumberInRange('release_ms', args.release_ms ?? seg.stop_timing?.release_ms ?? 8, STOP_RIGID_FLOOR.release_ms, 50, 'ms');
      if (!rChk.ok) return rChk;
      const aChk = assertNumberInRange('aspiration_ms', args.aspiration_ms ?? seg.stop_timing?.aspiration_ms ?? 0, 0, 1000, 'ms');
      if (!aChk.ok) return aChk;
      const closure = cChk.value;
      const release = rChk.value;
      const aspiration = aChk.value;
      const vChk = assertNumberInRange('vot_ms', args.vot_ms ?? seg.stop_timing?.vot_ms ?? (release + aspiration), -closure, release + aspiration, 'ms');
      if (!vChk.ok) return vChk;
      const vot = vChk.value;

      seg.stop_timing = {
        closure_ms: closure,
        release_ms: release,
        aspiration_ms: aspiration,
        vot_ms: vot,
        locked: args.locked !== undefined ? Boolean(args.locked) : seg.stop_timing?.locked,
      };
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'f0.set_targets': {
      const targets = (args.targets ?? []) as Array<{
        syllable_id: string;
        span_index?: number;
        m_st_per_s?: number;
        b_end_st?: number;
        note_hz?: number;
        lambda_per_s?: number;
        source?: 'user' | 'transfer' | 'score' | 'default';
      }>;
      if (!Array.isArray(targets) || targets.length === 0) {
        return fail({ code: 'validation_error', field: 'targets', hint: 'targets 数组不能为空' });
      }
      const dirtyAudio: DirtyRanges['audio'] = [];
      let minF = Number.MAX_SAFE_INTEGER;
      let maxF = 0;
      for (const item of targets) {
        const owner = findSyllableOwner(next, item.syllable_id);
        if (!owner) {
          return fail({ code: 'not_found', field: 'syllable_id', value: item.syllable_id, hint: `未找到音节 ${item.syllable_id}` });
        }
        if (item.m_st_per_s !== undefined && (typeof item.m_st_per_s !== 'number' || !Number.isFinite(item.m_st_per_s))) {
          return fail({
            code: 'out_of_range',
            field: 'm_st_per_s',
            value: item.m_st_per_s,
            allowed: { min: -Number.MAX_VALUE, max: Number.MAX_VALUE, unit: 'st/s' },
            hint: '斜率 m_st_per_s 须为有限数字',
          });
        }
        const voice = next.voices[owner.clip.voice_id ?? next.voice_order[0]];
        const fRef = voice?.f0_ref_hz ?? 125;
        let bEndSt = item.b_end_st ?? 0;
        if (item.note_hz !== undefined) {
          const hzChk = assertValidF0Hz('note_hz', item.note_hz);
          if (!hzChk.ok) return hzChk;
          bEndSt = 12 * Math.log2(item.note_hz / fRef);
        } else {
          if (typeof bEndSt !== 'number' || !Number.isFinite(bEndSt)) {
            return fail({ code: 'out_of_range', field: 'b_end_st', value: bEndSt, hint: 'b_end_st 须为有限数字' });
          }
          const effHz = fRef * Math.pow(2, bEndSt / 12);
          const hzChk = assertValidF0Hz('b_end_st', effHz);
          if (!hzChk.ok) return hzChk;
        }
        const lamChk = assertNumberInRange('lambda_per_s', item.lambda_per_s ?? 60, 1, 120, '1/s');
        if (!lamChk.ok) return lamChk;
        const lam = lamChk.value;

        const src = item.source ?? 'user';
        const spanIdx = item.span_index ?? 0;
        if (
          typeof spanIdx !== 'number' ||
          !Number.isInteger(spanIdx) ||
          spanIdx < 0 ||
          spanIdx > owner.syllable.targets.length
        ) {
          return fail({
            code: 'out_of_range',
            field: 'span_index',
            value: item.span_index,
            allowed: { min: 0, max: owner.syllable.targets.length, unit: 'index' },
            hint: `span_index (${String(spanIdx)}) 须为连续的非负整数 [0, ${owner.syllable.targets.length}]`,
          });
        }
        if (!owner.syllable.targets[spanIdx]) {
          owner.syllable.targets[spanIdx] = {
            id: `qta_${owner.syllable.id}_${spanIdx}`,
            span_id: `${owner.syllable.id}_sp_${spanIdx}`,
            start_smp: owner.syllable.start_smp,
            end_smp: owner.syllable.end_smp,
            voiced: true,
            candidates: {},
          };
        }
        const cand: QtaTargetCandidate = {
          m_st_per_s: item.m_st_per_s ?? 0,
          b_end_st: bEndSt,
          lambda_per_s: lam,
          source: src,
          rule: 'command_bus',
        };
        owner.syllable.targets[spanIdx].candidates[src] = cand;
        const spanDirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
        dirtyAudio.push(...spanDirty.audio);
        if (spanDirty.video[1] >= spanDirty.video[0]) {
          minF = Math.min(minF, spanDirty.video[0]);
          maxF = Math.max(maxF, spanDirty.video[1]);
        }
      }
      dirty = {
        audio: dirtyAudio,
        video: minF <= maxF ? [minF, maxF] : [0, 0],
      };
      break;
    }

    case 'f0.draw': {
      const mode = String(args.mode ?? 'residual');
      if (mode === 'pin') {
        const points = (args.points ?? []) as F0PinPoint[];
        if (!Array.isArray(points) || points.length < 2) {
          return fail({ code: 'validation_error', field: 'points', hint: '钉住曲线至少需要 2 个点' });
        }
        for (const pt of points) {
          if (!Number.isInteger(pt.t_smp) || pt.t_smp < 0) {
            return fail({
              code: 'out_of_range',
              field: 'points.t_smp',
              value: pt.t_smp,
              allowed: { min: 0, max: Number.MAX_SAFE_INTEGER, unit: 'smp' },
              hint: '钉住曲线时间点 t_smp 须为非负整数采样点',
            });
          }
          const r = assertValidF0Hz('points.f0_hz', pt.f0_hz);
          if (!r.ok) return r;
        }
        const transChk = assertNumberInRange('transition_ms', args.transition_ms ?? 30, 0, 5000, 'ms');
        if (!transChk.ok) return transChk;
        const exitChk = assertNumberInRange('exit_fit_ms', args.exit_fit_ms ?? 35, 0, 5000, 'ms');
        if (!exitChk.ok) return exitChk;
        const sorted = [...points].sort((a, b) => a.t_smp - b.t_smp);
        const pinStartSmp = sorted[0].t_smp;
        const pinEndSmp = sorted[sorted.length - 1].t_smp;
        if (pinEndSmp <= pinStartSmp) {
          return fail({
            code: 'out_of_range',
            field: 'points',
            value: pinEndSmp,
            allowed: { min: pinStartSmp + 1, max: Number.MAX_SAFE_INTEGER, unit: 'smp' },
            hint: '钉住曲线终点采样必须大于起点采样 (start_smp < end_smp)',
          });
        }
        next.f0_pins = next.f0_pins ?? [];
        next.f0_pins.push({
          id: String(args.id ?? `pin_${next.revision + 1}`),
          start_smp: pinStartSmp,
          end_smp: pinEndSmp,
          points: sorted,
          transition_ms: transChk.value,
          exit_fit_ms: exitChk.value,
          snap_entry: Boolean(args.snap_entry),
        });
      } else {
        const sylId = String(args.syllable_id ?? args.span_id ?? '');
        const owner = findSyllableOwner(next, sylId);
        if (!owner) {
          return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
        }
        const points = (args.points ?? []) as F0ResidualPoint[];
        if (!Array.isArray(points) || points.length < 2) {
          return fail({ code: 'validation_error', field: 'points', hint: '残差曲线至少需要 2 个点' });
        }
        for (const pt of points) {
          const ru = assertInRange('points.u', pt.u, 0, 1, 'norm');
          if (!ru.ok) return ru;
          const rs = assertInRange('points.st', pt.st, -24, 24, 'st');
          if (!rs.ok) return rs;
        }
        const fChk = assertNumberInRange('feather_ms', args.feather_ms ?? 30, 0, 5000, 'ms');
        if (!fChk.ok) return fChk;
        owner.syllable.overrides.f0_resid.push({
          id: String(args.id ?? `res_${next.revision + 1}`),
          span_id: owner.syllable.id,
          points: cloneJson(points),
          feather_ms: fChk.value,
        });
        dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      }
      break;
    }

    case 'f0.set_vibrato': {
      const sylId = args.syllable_id ? String(args.syllable_id) : undefined;
      const rawCfg = (args.vibrato ?? args) as Partial<VibratoConfig>;
      const cfg: Partial<VibratoConfig> = {
        ...(rawCfg.enabled !== undefined ? { enabled: Boolean(rawCfg.enabled) } : {}),
        ...(rawCfg.rate_hz !== undefined ? { rate_hz: rawCfg.rate_hz } : {}),
        ...(rawCfg.depth_cents !== undefined ? { depth_cents: rawCfg.depth_cents } : {}),
        ...(rawCfg.delay_ms !== undefined ? { delay_ms: rawCfg.delay_ms } : {}),
        ...(rawCfg.fade_in_ms !== undefined ? { fade_in_ms: rawCfg.fade_in_ms } : {}),
        ...(rawCfg.fade_out_ms !== undefined ? { fade_out_ms: rawCfg.fade_out_ms } : {}),
        ...(rawCfg.min_hold_ms !== undefined ? { min_hold_ms: rawCfg.min_hold_ms } : {}),
      };
      if (cfg.rate_hz !== undefined) {
        const r = assertNumberInRange('rate_hz', cfg.rate_hz, 1, 15, 'Hz');
        if (!r.ok) return r;
      }
      if (cfg.depth_cents !== undefined) {
        const r = assertNumberInRange('depth_cents', cfg.depth_cents, 0, 200, 'cents');
        if (!r.ok) return r;
      }
      for (const timingField of ['delay_ms', 'fade_in_ms', 'fade_out_ms', 'min_hold_ms'] as const) {
        const val = cfg[timingField];
        if (val !== undefined) {
          const r = checkRange(val, { min: 0, unit: 'ms' }, timingField);
          if (!r.ok) return r;
        }
      }
      if (sylId) {
        const owner = findSyllableOwner(next, sylId);
        if (!owner) return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
        owner.syllable.overrides.vibrato = { ...owner.syllable.overrides.vibrato, ...cloneJson(cfg) };
        dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      } else {
        next.vibrato = {
          enabled: cfg.enabled ?? next.vibrato?.enabled ?? false,
          rate_hz: cfg.rate_hz ?? next.vibrato?.rate_hz ?? 5.5,
          depth_cents: cfg.depth_cents ?? next.vibrato?.depth_cents ?? 25,
          delay_ms: cfg.delay_ms ?? next.vibrato?.delay_ms ?? 200,
          fade_in_ms: cfg.fade_in_ms ?? next.vibrato?.fade_in_ms ?? 120,
          fade_out_ms: cfg.fade_out_ms ?? next.vibrato?.fade_out_ms ?? 90,
          min_hold_ms: cfg.min_hold_ms ?? next.vibrato?.min_hold_ms ?? 400,
        };
      }
      break;
    }

    case 'voice.set_glottis': {
      const sylId = String(args.syllable_id ?? args.syllable ?? '');
      const preset = String(args.preset ?? 'modal');
      if (!isPhonationRegime(preset)) {
        return fail({
          code: 'validation_error',
          field: 'preset',
          value: preset,
          allowed: ['pressed', 'modal', 'breathy', 'whisper', 'creaky', 'falsetto'],
          hint: `无效的发声类型预设 ${preset}`,
        });
      }
      const bChk = assertNumberInRange('blend', args.blend ?? 1.0, 0, 1, 'ratio');
      if (!bChk.ok) return bChk;
      const u0Chk = assertNumberInRange('u0', args.u0 ?? 0.0, 0, 1, 'norm');
      if (!u0Chk.ok) return u0Chk;
      const u1Chk = assertNumberInRange('u1', args.u1 ?? 1.0, 0, 1, 'norm');
      if (!u1Chk.ok) return u1Chk;
      const blend = bChk.value;
      const u0 = u0Chk.value;
      const u1 = u1Chk.value;
      if (u0 > u1) {
        return fail({
          code: 'out_of_range',
          field: 'u1',
          value: u1,
          allowed: { min: u0, max: 1, unit: 'norm' },
          hint: `glottis 区间终点 u1 (${u1}) 不能小于起点 u0 (${u0})`,
        });
      }

      const owner = findSyllableOwner(next, sylId);
      if (!owner) {
        return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
      }
      owner.syllable.overrides.glottis.push({ u0, u1, preset: preset as PhonationRegime, blend });
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'voice.set_pressure': {
      const sylId = String(args.syllable_id ?? args.syllable ?? '');
      const points = (args.points ?? []) as PressurePoint[];
      if (!Array.isArray(points) || points.length === 0) {
        return fail({ code: 'validation_error', field: 'points', hint: '气压控制点不能为空' });
      }
      for (const pt of points) {
        const uChk = assertInRange('points.u', pt.u, 0, 1, 'norm');
        if (!uChk.ok) return uChk;
        const pChk = assertInRange('points.pressure_pa', pt.pressure_pa, PRESSURE_LIMIT_PA.min, PRESSURE_LIMIT_PA.max, 'Pa');
        if (!pChk.ok) return pChk;
      }
      const owner = findSyllableOwner(next, sylId);
      if (!owner) {
        return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
      }
      owner.syllable.overrides.pressure = cloneJson(points);
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'voice.set_perturbation': {
      const cfg = args as Partial<PerturbationConfig>;
      if (cfg.flutter !== undefined) {
        const r = assertInRange('flutter', cfg.flutter, 0, 100, '%');
        if (!r.ok) return r;
      }
      if (cfg.shimmer !== undefined) {
        const r = assertInRange('shimmer', cfg.shimmer, 0, 100, '%');
        if (!r.ok) return r;
      }
      next.perturbation = {
        flutter: cfg.flutter ?? next.perturbation?.flutter ?? 20,
        shimmer: cfg.shimmer ?? next.perturbation?.shimmer ?? 0,
        seed: cfg.seed ?? next.perturbation?.seed ?? 20261120,
      };
      break;
    }

    case 'phonation.set_anchors': {
      const anchors = (args.anchors ?? []) as PhonationAnchor[];
      if (!Array.isArray(anchors)) {
        return fail({ code: 'validation_error', field: 'anchors', hint: 'anchors 必须为数组' });
      }
      const nextOrder: string[] = [];
      const nextMap: Record<string, PhonationAnchor> = {};
      for (const anc of anchors) {
        const idChk = assertSafeId('anchors.id', anc.id);
        if (!idChk.ok) return idChk;
        if (Object.hasOwn(nextMap, anc.id)) {
          return fail({ code: 'validation_error', field: 'anchors.id', value: anc.id, hint: `发声类型锚点 id 重复: ${anc.id}` });
        }
        if (!isPhonationRegime(anc.regime)) {
          return fail({
            code: 'validation_error',
            field: 'anchors.regime',
            value: anc.regime,
            allowed: ['pressed', 'modal', 'breathy', 'whisper', 'creaky', 'falsetto'],
            hint: `不支持的离散发声类型 ${anc.regime}`,
          });
        }
        if (!Number.isInteger(anc.t_smp) || anc.t_smp < 0 || anc.t_smp > SAMPLE_RATE_HZ * 600) {
          return fail({
            code: 'out_of_range',
            field: 'anchors.t_smp',
            value: anc.t_smp,
            allowed: { min: 0, max: SAMPLE_RATE_HZ * 600, unit: 'smp' },
            hint: '发声态锚点 t_smp 须为 [0, 600 s] 范围内的整数采样点',
          });
        }
        const bChk = assertInRange('anchors.blend', anc.blend ?? 1, 0, 1, 'ratio');
        if (!bChk.ok) return bChk;
        if (anc.glottis) {
          const gChk = validateGlottisM27(anc.glottis);
          if (!gChk.ok) return gChk;
        }
        const voice = validateVoqsAnchor(anc);
        if (!voice.ok) return voice;
        nextOrder.push(anc.id);
        nextMap[anc.id] = cloneJson(anc);
      }
      next.phonation_anchor_order = nextOrder;
      next.phonation_anchors = nextMap;
      break;
    }

    case 'textgrid.set_boundary': {
      const clipId = String(args.clip_id ?? next.clip_order[0] ?? '');
      const syllableId = String(args.syllable_id ?? '');
      const segmentId = args.segment_id ? String(args.segment_id) : undefined;
      const newEndSmp = Number(args.new_end_smp ?? args.to_smp);
      const newStartSmp = args.new_start_smp !== undefined ? Number(args.new_start_smp) : undefined;
      const clip = next.clips[clipId];
      if (!clip) {
        return fail({ code: 'not_found', field: 'clip_id', value: clipId, hint: `未找到片段 ${clipId}` });
      }
      const retimed = retime(
        clip,
        { clip_id: clipId, syllable_id: syllableId, segment_id: segmentId, new_start_smp: newStartSmp, new_end_smp: newEndSmp },
        next.phonation_anchors,
        next.f0_pins ?? [],
      );
      if (!retimed.ok) return retimed;
      next.clips[clipId] = retimed.value.clip;
      next.phonation_anchors = retimed.value.phonation_anchors;
      next.f0_pins = retimed.value.f0_pins;
      for (const w of retimed.value.warnings) warnings.push({ code: 'retime.warning', at: syllableId, message: w });
      dirty = dirtyFromSpan(clipId, clip.start_smp, retimed.value.clip.end_smp, fps);
      break;
    }

    case 'lyrics.set_reading': {
      const sylId = String(args.syllable_id ?? args.syllable ?? '');
      const owner = findSyllableOwner(next, sylId);
      if (!owner) return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
      if (Array.isArray(args.ipa)) owner.syllable.ipa = [...(args.ipa as string[])];
      if (typeof args.tone_levels === 'string') owner.syllable.tone_levels = args.tone_levels;
      if (typeof args.text === 'string') owner.syllable.text = args.text;
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'sing.set_lead': {
      const sylId = String(args.syllable_id ?? args.target ?? '');
      const owner = findSyllableOwner(next, sylId);
      if (!owner) return fail({ code: 'not_found', field: 'syllable_id', value: sylId, hint: `未找到音节 ${sylId}` });
      if (args.lead_ms !== undefined && args.lead_ms !== null) {
        const r = assertNumberInRange('lead_ms', args.lead_ms, 0, 400, 'ms');
        if (!r.ok) return r;
        owner.syllable.anchor.lead_ms = r.value;
      }
      if (args.bias_ms !== undefined) {
        const r = assertNumberInRange('bias_ms', args.bias_ms, -120, 120, 'ms');
        if (!r.ok) return r;
        owner.syllable.anchor.bias_ms = r.value;
      }
      dirty = dirtyFromSpan(owner.clip.id, owner.syllable.start_smp, owner.syllable.end_smp, fps);
      break;
    }

    case 'score.apply': {
      const rawClipId = args.clip_id ?? `cl_${next.revision + 1}`;
      const idChk = assertSafeId('clip_id', rawClipId);
      if (!idChk.ok) return idChk;
      const clipId = idChk.value;
      const clip = args.clip as Clip | undefined;
      if (!clip || typeof clip !== 'object') {
        return fail({ code: 'validation_error', field: 'clip', hint: 'score.apply 需要有效 clip 数据' });
      }
      next.clips[clipId] = cloneJson(clip);
      if (!next.clip_order.includes(clipId)) {
        next.clip_order.push(clipId);
      }
      dirty = dirtyFromSpan(clipId, clip.start_smp, clip.end_smp, fps);
      break;
    }

    case 'clip.edit': {
      const action = String(args.action ?? '');
      const clipId = String(args.clip_id ?? args.clip ?? '');
      const clip = next.clips[clipId];
      if (action === 'insert' && args.value) {
        const newClip = cloneJson(args.value as Clip);
        const idChk = assertSafeId('value.id', newClip?.id);
        if (!idChk.ok) return idChk;
        next.clips[newClip.id] = newClip;
        if (!next.clip_order.includes(newClip.id)) next.clip_order.push(newClip.id);
        dirty = dirtyFromSpan(newClip.id, newClip.start_smp, newClip.end_smp, fps);
        break;
      }
      if (!clip) {
        return fail({ code: 'not_found', field: 'clip_id', value: clipId, hint: `未找到片段 ${clipId}` });
      }
      if (action === 'move') {
        const rawTo = args.to_smp ?? args.at_smp ?? clip.start_smp;
        if (typeof rawTo !== 'number' || !Number.isInteger(rawTo) || rawTo < 0 || rawTo > SAMPLE_RATE_HZ * 600) {
          return fail({
            code: 'out_of_range',
            field: 'to_smp',
            value: rawTo,
            allowed: { min: 0, max: SAMPLE_RATE_HZ * 600, unit: 'smp' },
            hint: '移动目标位置 to_smp 须为 [0, 600 s] 范围内的整数采样点',
          });
        }
        const toSmp = rawTo;
        const delta = toSmp - clip.start_smp;
        clip.start_smp += delta;
        clip.end_smp += delta;
        for (const sid of clip.syllable_order) {
          const syl = clip.syllables[sid];
          syl.start_smp += delta;
          syl.end_smp += delta;
          for (const seg of syl.segments) {
            seg.start_smp += delta;
            seg.end_smp += delta;
          }
          for (const ts of syl.targets) {
            ts.start_smp += delta;
            ts.end_smp += delta;
          }
        }
        dirty = dirtyFromSpan(clipId, Math.min(clip.start_smp, clip.start_smp - delta), Math.max(clip.end_smp, clip.end_smp - delta), fps);
      } else if (action === 'trim') {
        const rawStart = args.start_smp !== undefined ? args.start_smp : clip.start_smp;
        const rawEnd = args.end_smp !== undefined ? args.end_smp : clip.end_smp;
        if (typeof rawStart !== 'number' || !Number.isInteger(rawStart) || rawStart < 0) {
          return fail({
            code: 'out_of_range',
            field: 'start_smp',
            value: rawStart,
            allowed: { min: 0, max: Number.MAX_SAFE_INTEGER, unit: 'smp' },
            hint: '裁剪起点 start_smp 须为非负整数采样点',
          });
        }
        if (typeof rawEnd !== 'number' || !Number.isInteger(rawEnd) || rawEnd <= rawStart) {
          return fail({
            code: 'out_of_range',
            field: 'end_smp',
            value: rawEnd,
            allowed: { min: rawStart + 1, max: Number.MAX_SAFE_INTEGER, unit: 'smp' },
            hint: '裁剪终点 end_smp 须为大于 start_smp 的整数采样点',
          });
        }
        const newStart = rawStart;
        const newEnd = rawEnd;
        clip.start_smp = newStart;
        clip.end_smp = newEnd;
        dirty = dirtyFromSpan(clipId, newStart, newEnd, fps);
      } else if (action === 'delete') {
        dirty = dirtyFromSpan(clipId, clip.start_smp, clip.end_smp, fps);
        delete next.clips[clipId];
        next.clip_order = next.clip_order.filter((id) => id !== clipId);
        for (const track of Object.values(next.tracks)) {
          if (Array.isArray(track.clip_order)) {
            track.clip_order = track.clip_order.filter((id) => id !== clipId);
          }
        }
      } else if (action === 'switch_variant') {
        const variant = String(args.variant ?? 'synth') as Clip['active_variant'];
        clip.active_variant = variant;
        dirty = dirtyFromSpan(clipId, clip.start_smp, clip.end_smp, fps);
      } else {
        return fail({ code: 'validation_error', field: 'action', value: action, hint: `未知 clip.edit 操作: ${action}` });
      }
      break;
    }

    case 'visual.add_layer': {
      const layer = args.layer as VisualLayer | undefined;
      if (!layer || typeof layer !== 'object') {
        return fail({ code: 'validation_error', field: 'layer', hint: '缺少有效图层定义' });
      }
      const idChk = assertSafeId('layer.id', layer.id);
      if (!idChk.ok) return idChk;
      next.layers[layer.id] = cloneJson(layer);
      if (!next.layer_order.includes(layer.id)) next.layer_order.push(layer.id);
      break;
    }

    case 'visual.set_keys': {
      const layerId = String(args.layer_id ?? args.layer ?? '');
      const layer = next.layers[layerId];
      if (!layer) {
        return fail({ code: 'not_found', field: 'layer_id', value: layerId, hint: `未找到视觉图层 ${layerId}` });
      }
      const prop = String(args.prop ?? 'scale');
      if (prop === '__proto__' || prop === 'constructor' || prop === 'prototype') {
        return fail({ code: 'validation_error', field: 'prop', value: prop, hint: '非法的关键帧属性名' });
      }
      const keys = (args.keys ?? []) as VisualLayerKeyframe[];
      layer.keys = layer.keys ?? {};
      layer.keys[prop] = cloneJson(keys);
      break;
    }

    case 'visual.bind_beat': {
      const layerId = String(args.layer_id ?? args.layer ?? '');
      const layer = next.layers[layerId];
      if (!layer) {
        return fail({ code: 'not_found', field: 'layer_id', value: layerId, hint: `未找到视觉图层 ${layerId}` });
      }
      const prop = String(args.prop ?? 'scale');
      if (prop === '__proto__' || prop === 'constructor' || prop === 'prototype') {
        return fail({ code: 'validation_error', field: 'prop', value: prop, hint: '非法的关键帧属性名' });
      }
      const pulse = Number(args.pulse ?? 0.04);
      const decayMs = Number(args.decay_ms ?? 120);
      layer.keys = layer.keys ?? {};
      layer.keys[prop] = [{ at: { bind: 'beat' }, pulse, decay_ms: decayMs }];
      break;
    }

    case 'subtitle.style': {
      const layerId = String(args.layer_id ?? next.layer_order.find((id) => next.layers[id]?.kind === 'subtitle') ?? '');
      const layer = next.layers[layerId];
      if (!layer) {
        return fail({ code: 'not_found', field: 'layer_id', value: layerId, hint: '未找到字幕图层' });
      }
      const stylePatch = (args.style ?? args) as Partial<SubtitleStyleConfig>;
      layer.style = {
        font_family: stylePatch.font_family ?? layer.style?.font_family ?? 'Doulos SIL',
        font_size_px: stylePatch.font_size_px ?? layer.style?.font_size_px ?? 42,
        tilt_deg: stylePatch.tilt_deg ?? layer.style?.tilt_deg ?? 0,
        reveal_mode: stylePatch.reveal_mode ?? layer.style?.reveal_mode ?? 'char_by_char',
        text_color: stylePatch.text_color ?? layer.style?.text_color ?? '#ffffff',
        highlight_color: stylePatch.highlight_color ?? layer.style?.highlight_color ?? '#0969da',
        show_ipa: stylePatch.show_ipa ?? layer.style?.show_ipa ?? true,
        show_translation: stylePatch.show_translation ?? layer.style?.show_translation ?? false,
        safe_margin_px: stylePatch.safe_margin_px ?? layer.style?.safe_margin_px ?? [96, 54],
        size_jitter: stylePatch.size_jitter ?? layer.style?.size_jitter,
        angle_jitter: stylePatch.angle_jitter ?? layer.style?.angle_jitter,
        color_jitter: stylePatch.color_jitter ?? layer.style?.color_jitter,
      };
      break;
    }

    default:
      return fail({
        code: 'validation_error',
        field: 'op',
        value: cmd.op,
        hint: `未登记的语义命令: ${cmd.op}`,
      });
  }

  next.revision = project.revision + 1;
  const { patch, inverse } = diffJsonPatch(project, next);

  return {
    ok: true,
    next,
    result: {
      ok: true,
      revision: next.revision,
      patch,
      inverse,
      dirty,
      warnings,
    },
  };
}

/**
 * Stateful Command Bus owning the active project + unified UndoRedoStack + AI proposal preview.
 */
export class CommandBus {
  private project: VcProject;
  private stack: UndoRedoStack;
  private oplog: UndoEntry[] = [];
  private maxHistory: number;

  constructor(initialProject: VcProject, maxHistory: number = 200) {
    this.maxHistory = Math.max(1, Math.floor(maxHistory));
    this.project = cloneJson(initialProject);
    this.stack = new UndoRedoStack(this.maxHistory);
  }

  private appendOpLog(entry: UndoEntry): void {
    this.oplog.push(entry);
    if (this.oplog.length > this.maxHistory) {
      this.oplog.splice(0, this.oplog.length - this.maxHistory);
    }
  }

  getProject(): VcProject {
    return this.project;
  }

  getRevision(): number {
    return this.project.revision;
  }

  canUndo(): boolean {
    return this.stack.canUndo();
  }

  canRedo(): boolean {
    return this.stack.canRedo();
  }

  getOpLog(): readonly UndoEntry[] {
    return this.oplog;
  }

  execute(cmd: CommandInput): CommandOutcome {
    const res = applySemanticCommand(this.project, cmd);
    if (!res.ok) return res;

    const entry: UndoEntry = {
      id: `op_${res.result.revision}`,
      label: cmd.op,
      actor: cmd.actor ?? 'user',
      revision_before: this.project.revision,
      revision_after: res.result.revision,
      patch: res.result.patch,
      inverse: res.result.inverse,
      commands: [cloneJson(cmd)],
      timestamp_ms: Date.now(),
    };
    this.project = res.next;
    this.stack.push(entry);
    this.appendOpLog(entry);
    return res.result;
  }

  executeTransaction(commands: readonly CommandInput[], label: string = 'transaction'): CommandOutcome {
    if (commands.length === 0) {
      return fail({ code: 'validation_error', field: 'commands', hint: '事务命令列表不能为空' });
    }
    const before = this.project;
    let working = cloneJson(this.project);
    const allWarnings: CommandExecutionResult['warnings'] = [];
    const dirtyAudio: DirtyRanges['audio'] = [];
    let minF = Number.MAX_SAFE_INTEGER;
    let maxF = 0;

    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];
      const stepCmd: CommandInput = {
        ...cmd,
        base_revision: i === 0 && cmd.base_revision !== undefined ? cmd.base_revision : working.revision,
      };
      const stepRes = applySemanticCommand(working, stepCmd);
      if (!stepRes.ok) return stepRes;
      working = stepRes.next;
      allWarnings.push(...stepRes.result.warnings);
      dirtyAudio.push(...stepRes.result.dirty.audio);
      if (stepRes.result.dirty.video[1] > stepRes.result.dirty.video[0]) {
        minF = Math.min(minF, stepRes.result.dirty.video[0]);
        maxF = Math.max(maxF, stepRes.result.dirty.video[1]);
      }
    }

    // Bundle entire transaction as a single revision bump & single undo entry
    working.revision = before.revision + 1;
    const { patch, inverse } = diffJsonPatch(before, working);
    const dirty: DirtyRanges = {
      audio: dirtyAudio,
      video: minF <= maxF ? [minF, maxF] : [0, 0],
    };

    const entry: UndoEntry = {
      id: `tx_${working.revision}`,
      label,
      actor: commands[0]?.actor ?? 'ai',
      revision_before: before.revision,
      revision_after: working.revision,
      patch,
      inverse,
      commands: cloneJson([...commands]),
      timestamp_ms: Date.now(),
    };

    this.project = working;
    this.stack.push(entry);
    this.appendOpLog(entry);

    return {
      ok: true,
      revision: working.revision,
      patch,
      inverse,
      dirty,
      warnings: allWarnings,
    };
  }

  /**
   * AI proposal dry-run preview on an isolated project clone without mutating live project.
   */
  previewProposal(commands: readonly CommandInput[], label: string = 'ai_proposal'): Result<ProposalPreview> {
    if (commands.length === 0) {
      return fail({ code: 'validation_error', field: 'commands', hint: '提案命令列表不能为空' });
    }
    const before = cloneJson(this.project);
    let working = cloneJson(this.project);
    const warnings: CommandExecutionResult['warnings'] = [];
    const dirtyAudio: DirtyRanges['audio'] = [];
    let minF = Number.MAX_SAFE_INTEGER;
    let maxF = 0;
    const summary: string[] = [];

    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];
      const stepCmd: CommandInput = {
        ...cmd,
        actor: cmd.actor ?? 'ai',
        base_revision: i === 0 ? cmd.base_revision : working.revision,
      };
      const stepRes = applySemanticCommand(working, stepCmd);
      if (!stepRes.ok) return stepRes;
      working = stepRes.next;
      warnings.push(...stepRes.result.warnings);
      dirtyAudio.push(...stepRes.result.dirty.audio);
      if (stepRes.result.dirty.video[1] > stepRes.result.dirty.video[0]) {
        minF = Math.min(minF, stepRes.result.dirty.video[0]);
        maxF = Math.max(maxF, stepRes.result.dirty.video[1]);
      }
      summary.push(`${cmd.op}(${JSON.stringify(cmd.args)})`);
    }

    working.revision = before.revision + 1;
    const { patch, inverse } = diffJsonPatch(before, working);

    return ok({
      id: `prop_${Date.now()}_${before.revision}`,
      base_revision: before.revision,
      commands: cloneJson([...commands]),
      patches: patch,
      inverse,
      dirty: { audio: dirtyAudio, video: minF <= maxF ? [minF, maxF] : [0, 0] },
      warnings,
      before_project: before,
      after_project: working,
      summary,
    });
  }

  commitProposal(preview: ProposalPreview): CommandOutcome {
    if (preview.base_revision !== this.project.revision) {
      return fail({
        code: 'conflict',
        field: 'base_revision',
        value: preview.base_revision,
        hint: `提案基线版本 (${preview.base_revision}) 与当前工程版本 (${this.project.revision}) 冲突，请重新生成提案`,
      });
    }
    return this.executeTransaction(preview.commands, `proposal:${preview.id}`);
  }

  undo(): CommandOutcome {
    const entry = this.stack.popUndo();
    if (!entry) {
      return fail({ code: 'not_found', field: 'undo', hint: '没有可撤销的操作' });
    }
    const nextRevision = this.project.revision + 1;
    const restored = applyJsonPatch(this.project, entry.inverse);
    restored.revision = nextRevision;
    this.project = restored;
    return {
      ok: true,
      revision: this.project.revision,
      patch: entry.inverse,
      inverse: entry.patch,
      dirty: emptyDirty(),
      warnings: [],
    };
  }

  redo(): CommandOutcome {
    const entry = this.stack.popRedo();
    if (!entry) {
      return fail({ code: 'not_found', field: 'redo', hint: '没有可重做的操作' });
    }
    const nextRevision = this.project.revision + 1;
    const restored = applyJsonPatch(this.project, entry.patch);
    restored.revision = nextRevision;
    this.project = restored;
    return {
      ok: true,
      revision: this.project.revision,
      patch: entry.patch,
      inverse: entry.inverse,
      dirty: emptyDirty(),
      warnings: [],
    };
  }
}

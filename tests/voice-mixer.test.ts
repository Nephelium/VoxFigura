import { describe, expect, it } from 'vitest';
import type { TextGridDocument, TextGridInterval } from '@vocalcut/core';
import {
  DIPLOPHONIA_MODE_OPTIONS,
  VOQS_BUILTIN_PRESET_DEFAULTS,
  buildMixerHandoffFileName,
  curveSparklinePath,
  extractAlignedIntervals,
  formatAudioTime,
  formatSemitoneShift,
  getDisabledMixerPresetNotice,
  isCreakyMixerPreset,
  isCurveEngaged,
  isDiplophoniaMixerPreset,
  isMixerPresetDisabled,
  isMixerPresetExperimental,
  mixerAnchors,
  normalizeMixerPreset,
  parsePresetTitle,
  resolveMixerHandoffSource,
} from '../src/components/research/voice-mixer';
import { VOQS_PRESET_CURVES } from '../src/data/voqs-preset-curves';

function grid(intervals: TextGridInterval[]): TextGridDocument {
  return { xmin: 0, xmax: intervals[intervals.length - 1].xmax, tiers: [{
    kind: 'IntervalTier', name: 'phones', xmin: 0, xmax: intervals[intervals.length - 1].xmax, intervals,
  }] };
}

describe('调音台 TextGrid 对齐', () => {
  const a = grid([{ xmin: 0, xmax: 0.3, text: 's' }, { xmin: 0.3, xmax: 1, text: 'wan' }]);
  const b = grid([{ xmin: 0, xmax: 0.5, text: 's' }, { xmin: 0.5, xmax: 1.5, text: 'wan' }]);

  it('对齐不同长度的录音并合并共享边界', () => {
    expect(mixerAnchors(a, b, 1, 1.5)).toEqual([{ t_a: 0.3, t_b: 0.5 }]);
  });

  it('拒绝标签数相同但内容不同的区间层', () => {
    const unrelated = grid([{ xmin: 0, xmax: 0.5, text: 'S' }, { xmin: 0.5, xmax: 1.5, text: 'wan' }]);
    expect(() => mixerAnchors(a, unrelated, 1, 1.5)).toThrow('标签序列一致');
  });

  it('提取用于曲线画布标注的音素区间', () => {
    expect(extractAlignedIntervals(a)).toEqual([
      { xmin: 0, xmax: 0.3, text: 's' },
      { xmin: 0.3, xmax: 1, text: 'wan' },
    ]);
  });
});

describe('调音台界面纯函数工具', () => {
  it.each([5, 6])('将运行中的旧引擎假声预设 +%i st 更新为 +10 st', (shift) => {
    const preset = {
      id: 'falsetto', label: '假声', desc: '', f0_shift_semitones: shift,
      is_voiceless_target: false, builtin: true,
    };
    expect(normalizeMixerPreset(preset).f0_shift_semitones).toBe(10);
    expect(normalizeMixerPreset({ ...preset, builtin: false }).f0_shift_semitones).toBe(shift);
  });

  it('解析预设中英文标题与半音偏移格式', () => {
    expect(parsePresetTitle('气声 (Breathy)')).toEqual({ zh: '气声', en: 'Breathy' });
    expect(parsePresetTitle('我的自定义预设')).toEqual({ zh: '我的自定义预设', en: '' });
    expect(formatSemitoneShift(1.5)).toBe('+1.5 st');
    expect(formatSemitoneShift(-0.5)).toBe('-0.5 st');
    expect(formatSemitoneShift(0)).toBe('0 st');
  });

  it('判断混合轨启用状态并生成迷你曲线路径', () => {
    expect(isCurveEngaged([{ t: 0, v: 0 }, { t: 1, v: 0 }])).toBe(false);
    expect(isCurveEngaged([{ t: 0, v: 0 }, { t: 1, v: 0.85 }])).toBe(true);
    const path = curveSparklinePath([{ t: 0, v: 0 }, { t: 1, v: 1 }], 'linear', 40, 14);
    expect(path.startsWith('M0.0 12.5')).toBe(true);
    expect(path.endsWith('L40.0 1.5')).toBe(true);
    expect(formatAudioTime(65.4)).toBe('1:05');
  });

  it('正式开放 13 项内置预设（已移除双音调嗓音）并将两项嘎裂假声归入实验灰度试听区', () => {
    for (const id of [
      'modal',
      'breathy',
      'pressed',
      'creaky',
      'falsetto',
      'whispery',
      'whisper',
      'voiceless',
      'creak',
      'whispery_creaky',
      'whispery_falsetto',
      'raised_larynx',
      'lowered_larynx',
    ]) {
      expect(isMixerPresetDisabled({ id, builtin: true })).toBe(false);
      expect(isMixerPresetExperimental({ id, builtin: true })).toBe(false);
      expect(getDisabledMixerPresetNotice({ id, builtin: true })).toBeNull();
    }
    expect(VOQS_BUILTIN_PRESET_DEFAULTS.diplophonia).toBeUndefined();

    for (const id of ['creaky_falsetto', 'whispery_creaky_falsetto']) {
      expect(isMixerPresetDisabled({ id, builtin: true })).toBe(false);
      expect(isMixerPresetExperimental({ id, builtin: true })).toBe(true);
    }

    expect(isMixerPresetExperimental({ id: 'creaky_falsetto', builtin: false })).toBe(false);
    expect(getDisabledMixerPresetNotice({ id: 'whispery', builtin: false })).toBeNull();
    expect(isDiplophoniaMixerPreset({ id: 'diplophonia' })).toBe(true);
    expect(isDiplophoniaMixerPreset({ id: 'creaky' })).toBe(false);
    expect(DIPLOPHONIA_MODE_OPTIONS.map((m) => m.id)).toEqual(['parallel', 'ventricular', 'vertical']);
  });

  it('为 14 项内置 VoQS 预设全部提供实录 M33 14 维曲线并启用嘎裂/假声自动 F0 联动', () => {
    const voqsIds = [
      'modal', 'breathy', 'pressed', 'creaky', 'falsetto', 'whispery', 'whisper',
      'creak', 'whispery_creaky', 'whispery_falsetto', 'creaky_falsetto',
      'whispery_creaky_falsetto', 'raised_larynx', 'lowered_larynx',
    ];
    for (const id of voqsIds) {
      const snap = VOQS_PRESET_CURVES[id];
      expect(snap, `缺少 ${id} 曲线快照`).toBeDefined();
      expect(snap.source14).toHaveLength(14);
      for (const dim of snap.source14) {
        expect(dim.length).toBeGreaterThanOrEqual(48);
      }
    }
    for (const id of ['creaky', 'creak', 'whispery_creaky', 'falsetto', 'whispery_falsetto', 'creaky_falsetto', 'whispery_creaky_falsetto']) {
      expect(VOQS_BUILTIN_PRESET_DEFAULTS[id].default_f0_coupling).toBe(true);
    }
    for (const id of ['creaky', 'creak', 'whispery_creaky', 'creaky_falsetto', 'whispery_creaky_falsetto']) {
      expect(isCreakyMixerPreset({ id })).toBe(true);
    }
    expect(isCreakyMixerPreset({ id: 'falsetto' })).toBe(false);
    expect(isCreakyMixerPreset({ id: 'pressed' })).toBe(false);
  });

  it('在单人与双人模式下按可用性解析发送音源并支持保留重建基线或原声选择', () => {
    expect(
      resolveMixerHandoffSource('output', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: false,
        hasOutput: false,
      }),
    ).toBe('raw');

    expect(
      resolveMixerHandoffSource('output', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: false,
      }),
    ).toBe('raw');

    expect(
      resolveMixerHandoffSource('output', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: true,
      }),
    ).toBe('output');

    expect(
      resolveMixerHandoffSource('baseline', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: true,
      }),
    ).toBe('baseline');

    // 清空旧调音成品后，若声道重建基线仍在则保留用户的基线选择
    expect(
      resolveMixerHandoffSource('baseline', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: false,
      }),
    ).toBe('baseline');

    expect(
      resolveMixerHandoffSource('raw', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: true,
      }),
    ).toBe('raw');

    // preset 模式不允许选择双人模式专属的 sourceB
    expect(
      resolveMixerHandoffSource('sourceB', {
        mode: 'preset',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: true,
        hasSourceB: true,
      }),
    ).toBe('output');

    expect(
      resolveMixerHandoffSource('sourceB', {
        mode: 'dual',
        hasRaw: true,
        hasBaseline: true,
        hasOutput: true,
        hasSourceB: true,
      }),
    ).toBe('sourceB');

    expect(
      resolveMixerHandoffSource('output', {
        mode: 'dual',
        hasRaw: false,
        hasBaseline: false,
        hasOutput: false,
        hasSourceB: false,
      }),
    ).toBeNull();
  });

  it('按选择的发送音源与模式生成清晰的文件名', () => {
    expect(
      buildMixerHandoffFileName({
        source: 'output',
        mode: 'preset',
        baseName: '春江花月夜.flac',
        presetLabel: '气声 (Breathy)',
      }),
    ).toBe('春江花月夜 · 气声.wav');

    expect(
      buildMixerHandoffFileName({
        source: 'baseline',
        mode: 'preset',
        baseName: '春江花月夜.wav',
      }),
    ).toBe('春江花月夜 · 声道重建合成.wav');

    expect(
      buildMixerHandoffFileName({
        source: 'raw',
        mode: 'preset',
        baseName: '春江花月夜.flac',
      }),
    ).toBe('春江花月夜.flac');

    expect(
      buildMixerHandoffFileName({
        source: 'raw',
        mode: 'preset',
        baseName: '无后缀录音',
      }),
    ).toBe('无后缀录音.wav');

    expect(
      buildMixerHandoffFileName({
        source: 'output',
        mode: 'dual',
        baseName: '说话人甲.wav',
      }),
    ).toBe('说话人甲 · 双人器官混合.wav');

    expect(
      buildMixerHandoffFileName({
        source: 'baseline',
        mode: 'dual',
        baseName: '说话人甲.wav',
      }),
    ).toBe('说话人甲 · A声道重建合成.wav');

    expect(
      buildMixerHandoffFileName({
        source: 'sourceB',
        mode: 'dual',
        baseName: '说话人甲.wav',
        sourceBName: '说话人乙',
      }),
    ).toBe('说话人乙.wav');
  });
});

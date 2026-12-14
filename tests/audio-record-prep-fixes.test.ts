import { describe, expect, it, vi } from 'vitest';
import {
  ALIGNMENT_LANG_OPTIONS,
  isPurePhoneLang,
  toTranscriptionLang,
} from '@/components/research/alignment-options';
import {
  findPreferredPhoneTierIndex,
  isPhoneTierName,
  type MixerAnnotationTierView,
} from '@/components/research/mixer-prep-utils';
import { createModalBackdropGuard } from '@/components/research/modal-backdrop-guard';

function makePointerEvent(opts: {
  target: object;
  currentTarget: object;
  button?: number;
  isPrimary?: boolean;
  clientX?: number;
  clientY?: number;
}): PointerEvent {
  return {
    target: opts.target,
    currentTarget: opts.currentTarget,
    button: opts.button ?? 0,
    isPrimary: opts.isPrimary ?? true,
    clientX: opts.clientX ?? 100,
    clientY: opts.clientY ?? 100,
  } as unknown as PointerEvent;
}

describe('AudioRecordPrepModal & alignment fixes', () => {
  it('prevents closing when pointer drag starts inside modal card and releases over backdrop', () => {
    const mask = { id: 'mask' };
    const cardChild = { id: 'canvas' };
    const guard = createModalBackdropGuard();
    const closeFn = vi.fn();

    // Pointer down inside card, dragged onto backdrop and released -> click.self fires on mask
    guard.onPointerDown(makePointerEvent({ target: cardChild, currentTarget: mask, clientX: 200, clientY: 200 }));
    guard.onPointerMove(makePointerEvent({ target: mask, currentTarget: mask, clientX: 10, clientY: 200 }));
    guard.onPointerUp(makePointerEvent({ target: mask, currentTarget: mask, clientX: 10, clientY: 200 }));
    guard.onMaskClick(closeFn);

    expect(closeFn).not.toHaveBeenCalled();

    // Subsequent normal click directly on mask works cleanly
    guard.onPointerDown(makePointerEvent({ target: mask, currentTarget: mask, clientX: 12, clientY: 12 }));
    guard.onPointerUp(makePointerEvent({ target: mask, currentTarget: mask, clientX: 14, clientY: 13 }));
    guard.onMaskClick(closeFn);

    expect(closeFn).toHaveBeenCalledTimes(1);
  });

  it('prevents closing when pointer starts on mask and drags too far or releases on child, or when blocked', () => {
    const mask = { id: 'mask' };
    const child = { id: 'child' };
    let blocked = false;
    const guard = createModalBackdropGuard(() => blocked);
    const closeFn = vi.fn();

    // Drag > 6px on mask
    guard.onPointerDown(makePointerEvent({ target: mask, currentTarget: mask, clientX: 50, clientY: 50 }));
    guard.onPointerMove(makePointerEvent({ target: mask, currentTarget: mask, clientX: 60, clientY: 50 }));
    guard.onPointerUp(makePointerEvent({ target: mask, currentTarget: mask, clientX: 60, clientY: 50 }));
    guard.onMaskClick(closeFn);
    expect(closeFn).not.toHaveBeenCalled();

    // Down on mask, up on child
    guard.onPointerDown(makePointerEvent({ target: mask, currentTarget: mask, clientX: 50, clientY: 50 }));
    guard.onPointerUp(makePointerEvent({ target: child, currentTarget: mask, clientX: 50, clientY: 50 }));
    guard.onMaskClick(closeFn);
    expect(closeFn).not.toHaveBeenCalled();

    // Blocked while dragging / busy
    blocked = true;
    guard.onPointerDown(makePointerEvent({ target: mask, currentTarget: mask, clientX: 50, clientY: 50 }));
    guard.onPointerUp(makePointerEvent({ target: mask, currentTarget: mask, clientX: 50, clientY: 50 }));
    guard.onMaskClick(closeFn);
    expect(closeFn).not.toHaveBeenCalled();
  });

  it('prefers the phoneme tier by default and falls back safely to index 0', () => {
    const tier = (index: number, name: string): MixerAnnotationTierView => ({
      index,
      name,
      label: name,
      intervals: [],
    });

    expect(findPreferredPhoneTierIndex([tier(0, 'syllables'), tier(1, 'phones'), tier(2, 'speech_mask')])).toBe(1);
    expect(findPreferredPhoneTierIndex([tier(0, '音素'), tier(1, 'words')])).toBe(0);
    expect(findPreferredPhoneTierIndex([tier(0, 'words')])).toBe(0);
    expect(findPreferredPhoneTierIndex([])).toBe(0);
    expect(isPhoneTierName('phones')).toBe(true);
    expect(isPhoneTierName('syllables')).toBe(false);
  });

  it('exposes language-agnostic pure IPA alignment option and maps ASR lang safely', () => {
    const ipaOption = ALIGNMENT_LANG_OPTIONS.find((opt) => opt.value === 'ipa');
    expect(ipaOption).toEqual({ value: 'ipa', label: '纯音素（不限语种）' });
    expect(isPurePhoneLang('ipa')).toBe(true);
    expect(isPurePhoneLang('auto')).toBe(false);
    expect(toTranscriptionLang('ipa')).toBe('auto');
    expect(toTranscriptionLang('ja')).toBe('ja');
  });
});

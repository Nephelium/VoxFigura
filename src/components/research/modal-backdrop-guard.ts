export interface ModalBackdropGuard {
  onPointerDown: (ev: PointerEvent) => void;
  onPointerMove: (ev: PointerEvent) => void;
  onPointerUp: (ev: PointerEvent) => void;
  reset: () => void;
  onMaskClick: (closeFn: () => void) => void;
}

const MAX_MASK_CLICK_TRAVEL_PX = 6;

/**
 * Guard a modal backdrop against accidental closes when a pointer drag starts inside the card
 * (e.g. waveform selection, boundary drag, text selection) and releases outside over the mask.
 */
export function createModalBackdropGuard(isBlocked?: () => boolean): ModalBackdropGuard {
  let pressedOnSelf = false;
  let endedOnSelf = false;
  let movedTooFar = false;
  let downX = 0;
  let downY = 0;

  function reset(): void {
    pressedOnSelf = false;
    endedOnSelf = false;
    movedTooFar = false;
  }

  function onPointerDown(ev: PointerEvent): void {
    endedOnSelf = false;
    movedTooFar = false;
    if (ev.target === ev.currentTarget && ev.button === 0 && ev.isPrimary) {
      pressedOnSelf = true;
      downX = ev.clientX;
      downY = ev.clientY;
    } else {
      pressedOnSelf = false;
    }
  }

  function onPointerMove(ev: PointerEvent): void {
    if (!pressedOnSelf || movedTooFar) return;
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > MAX_MASK_CLICK_TRAVEL_PX) {
      movedTooFar = true;
    }
  }

  function onPointerUp(ev: PointerEvent): void {
    endedOnSelf =
      pressedOnSelf &&
      !movedTooFar &&
      ev.target === ev.currentTarget &&
      ev.button === 0 &&
      Math.hypot(ev.clientX - downX, ev.clientY - downY) <= MAX_MASK_CLICK_TRAVEL_PX;
  }

  function onMaskClick(closeFn: () => void): void {
    const shouldClose = pressedOnSelf && endedOnSelf && !movedTooFar && !(isBlocked?.() ?? false);
    reset();
    if (shouldClose) closeFn();
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    reset,
    onMaskClick,
  };
}

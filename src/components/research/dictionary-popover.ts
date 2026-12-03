import type { CSSProperties } from 'vue';

export function positionDictionaryPopover(
  button: HTMLButtonElement,
  panel: HTMLDivElement,
  scale: number,
): CSSProperties {
  // The trigger is inside the scaled workbench, and the fixed panel uses CSS zoom.
  // Convert the viewport coordinates to the panel's unscaled CSS pixels.
  const rect = button.getBoundingClientRect();
  const viewportWidth = window.innerWidth / scale;
  const viewportHeight = window.innerHeight / scale;
  const margin = 8;
  const gap = 6;
  const spaceAbove = rect.top / scale - gap - margin;
  const spaceBelow = viewportHeight - rect.bottom / scale - gap - margin;
  const contentHeight = panel.scrollHeight + (panel.offsetHeight - panel.clientHeight);
  const above = contentHeight > spaceBelow && spaceAbove > spaceBelow;

  return {
    left: `${Math.max(margin, Math.min(rect.left / scale, viewportWidth - panel.offsetWidth - margin))}px`,
    top: above ? undefined : `${rect.bottom / scale + gap}px`,
    bottom: above ? `${viewportHeight - rect.top / scale + gap}px` : undefined,
    maxHeight: `${Math.max(0, above ? spaceAbove : spaceBelow)}px`,
  };
}

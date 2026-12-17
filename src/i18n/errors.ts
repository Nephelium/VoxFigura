import { t, te } from './index';

export interface StructuredErrorLike {
  code?: string;
  field?: string;
  value?: unknown;
  allowed?: {
    min?: number;
    max?: number;
    exclusiveMin?: number;
    unit?: string;
    enum?: readonly string[];
  };
  hint?: string;
  message?: string;
  params?: Record<string, string | number | boolean | null | undefined>;
}

function formatAllowedRange(allowed?: StructuredErrorLike['allowed']): string {
  if (!allowed) return '';
  if (Array.isArray(allowed.enum) && allowed.enum.length > 0) {
    return allowed.enum.join(', ');
  }
  const unit = allowed.unit ? ` ${allowed.unit}` : '';
  if (typeof allowed.exclusiveMin === 'number' && typeof allowed.max === 'number') {
    return `(${allowed.exclusiveMin}, ${allowed.max}]${unit}`;
  }
  if (typeof allowed.exclusiveMin === 'number') {
    return `> ${allowed.exclusiveMin}${unit}`;
  }
  if (typeof allowed.min === 'number' && typeof allowed.max === 'number') {
    return `${allowed.min}..${allowed.max}${unit}`;
  }
  if (typeof allowed.min === 'number') {
    return `>= ${allowed.min}${unit}`;
  }
  if (typeof allowed.max === 'number') {
    return `<= ${allowed.max}${unit}`;
  }
  return '';
}

/**
 * Localize structured errors returned by packages/core-ts, engine/validation.py, or server/*.mjs.
 * Falls back cleanly to raw hint/message when no localized template exists for the code.
 */
export function formatApiError(input: unknown, fallbackKey = 'errors.unknown'): string {
  if (!input) return t(fallbackKey);
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return t(fallbackKey);
    const codeKey = `errors.code.${trimmed}`;
    return te(codeKey) ? t(codeKey) : trimmed;
  }
  const err = input as StructuredErrorLike;
  const code = typeof err.code === 'string' ? err.code.trim() : '';

  if (code === 'out_of_range') {
    const field = err.field ?? 'value';
    const value = err.value === undefined ? '' : String(err.value);
    const range = formatAllowedRange(err.allowed);
    if (range) {
      return t('errors.outOfRangeWithRange', { field, value, range });
    }
    return t('errors.outOfRange', { field, value });
  }

  if (code) {
    const codeKey = `errors.code.${code}`;
    if (te(codeKey)) {
      return t(codeKey, {
        field: err.field ?? '',
        value: err.value === undefined ? '' : String(err.value),
        range: formatAllowedRange(err.allowed),
        ...(err.params ?? {}),
      });
    }
  }

  if (typeof err.hint === 'string' && err.hint.trim()) return err.hint.trim();
  if (typeof err.message === 'string' && err.message.trim()) return err.message.trim();
  return t(fallbackKey);
}

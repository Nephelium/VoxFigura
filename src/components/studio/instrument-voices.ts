import { renderPluckedNote } from './plucked-strings';
import { renderWaveguidePhrase } from './stk-waveguides';
import { t } from '@/i18n';

export const instruments = [
  { value: 'piano' as const, get label() { return t('studio.instrument.piano'); } },
  { value: 'dizi' as const, get label() { return t('studio.instrument.dizi'); } },
  { value: 'xiao' as const, get label() { return t('studio.instrument.xiao'); } },
  { value: 'violin' as const, get label() { return t('studio.instrument.violin'); } },
  { value: 'erhu' as const, get label() { return t('studio.instrument.erhu'); } },
  { value: 'guzheng' as const, get label() { return t('studio.instrument.guzheng'); } },
  { value: 'pipa' as const, get label() { return t('studio.instrument.pipa'); } },
  { value: 'guitar' as const, get label() { return t('studio.instrument.guitar'); } },
] as const;

export type Instrument = typeof instruments[number]['value'];

export function supportsTremolo(instrument: Instrument): boolean {
  return instrument === 'pipa' || instrument === 'guzheng';
}

export interface InstrumentCue {
  hz: number;
  at: number;
  duration: number;
  volume: number;
  velocity?: number;
  legato?: boolean;
  tremolo?: boolean;
  instrument?: Instrument;
  lane?: string;
}

export function renderInstrumentNote(
  instrument: Exclude<Instrument, 'piano'>,
  note: InstrumentCue,
  sampleRate: number,
  variation: number,
): Float32Array<ArrayBuffer> {
  switch (instrument) {
    case 'dizi':
    case 'xiao':
    case 'violin':
    case 'erhu':
      return renderWaveguidePhrase(instrument, [note], sampleRate, variation);
    case 'guzheng':
    case 'pipa':
    case 'guitar':
      return renderPluckedNote(instrument, note, sampleRate, variation);
  }
}

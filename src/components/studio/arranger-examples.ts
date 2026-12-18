import type { ScoreNotationId, SongTonic } from '@vocalcut/core';
import type { Instrument } from './instrument-voices';
import { pipaXingExample } from './pipa-xing-example';
import { t } from '@/i18n';

export interface ArrangerAccompanimentRegion {
  /** Inclusive 0-based beat index from track start. */
  startBeat: number;
  /** Exclusive 0-based beat index from track start. */
  endBeat: number;
  instrument: Instrument;
}

export interface ArrangerAccompanimentSpec {
  name: string;
  instrument: Instrument;
  /** Optional relative track gain (default 1). */
  gain?: number;
  /** Pure instrumental score synchronized to the vocal beat grid. */
  score: string;
  /** Optional per-beat-range instrument overrides. */
  regions?: readonly ArrangerAccompanimentRegion[];
  /** Optional minimum note duration (in beats) that automatically enables per-note 轮指/摇指 on pipa/guzheng. */
  tremoloMinBeats?: number;
}

export interface ArrangerExampleSpec {
  id: string;
  title: string;
  badge: string;
  group?: string;
  credit?: string;
  notation: ScoreNotationId;
  lyrics: string;
  tonic: SongTonic;
  bpm: number;
  beatsPerMeasure: 2 | 3 | 4 | 6;
  /** Optional default reference speaker preset applied to the vocal track (e.g. `'default-female'`). */
  speakerReferenceId?: string;
  /** Optional default vocal portamento damping rate (`18..65`, higher = snappier transitions). */
  dampingRate?: number;
  /** Optional default relative gain (`0..2`, where `2` = 200%) for the main vocal track. */
  vocalGain?: number;
  interludeInstrument?: Instrument;
  /** Optional relative file under `public/examples/` (e.g. `'琵琶行.mid'`). */
  midiFile?: string;
  /** Optional relative `.vcproj` file under `public/examples/` (e.g. `'guanshanjiu.vcproj'`). */
  vcprojFile?: string;
  /** When true, load all MIDI tracks directly from `midiFile` without score compilation. */
  midiOnly?: boolean;
  /** Optional 0-based vocal syllable index -> Mandarin pinyin/tone override (e.g. `{ 19: 'zhang3' }`). */
  readingOverrides?: Readonly<Record<number, string>>;
  score: string;
  /** Optional synchronized accompaniment tracks loaded alongside the vocal melody. */
  accompaniments?: readonly ArrangerAccompanimentSpec[];
}

// 五色石南叶演唱，白居易词，王之炀传谱。依据井井提供的沁澜斯博鹭版谱图。
// 采用 JE 谱记谱法，每个字对应的音节用《》包裹，未包裹段为无词器乐间奏。
const opening = `《[3]/ [2]/》 《[1]/ 6/》 《[1]/ [2]/》 《[3]/// [2]/// [3]/.》 | 《[2]/ [3]/》 《[1]/ 6/》 《[2]/// [1]/// [2]:1.75》 |
《[1]/ 6/》 《6》 《[1]/ 6/》 《5》 | 《6/// 5/// 6/.》 《5/ 3/》 《3/// 5:1.875》`;
const answer = `《6》 《5/ 6/》 《[1]》 《[2]》 | 《[3]/// [2]/// [3]/.》 《[1]/// 6:0.875》 《5 -》 |
《6》 《[1]/ 6/》 《5/ 6/》 《5》 | 《[3]/ [2]/》 《[1]/ [2]/》 《[1] -》`;
const firstEnding = answer
  .replace('《[1]》 《[2]》 |', '《[1]》 《[2]/// [1]/// [2]/.》 |')
  .replace(/《\[1\] -》$/u, '@rit 《[1] -》');
const interlude = `@tempo [2]/// [3]/// [5]:1.25 [3] [2]/// [3]//. [2]/// [2]//. [1]/ |
[2] [5]/ [3]. 5/ 6/ | [1]/ [2]//// [3]//// [2]//. [1]/ 6/ [1]/. [2]/. [3]/ | [5] - 0 [2]/// [3]//. [5]/ |
[6]/ [6]/// [[1]]//. [[1]]/ [6] [5]/// [6]//. [5]/ [3]/ | [5]/ [6] [2]/// [3]:1.375 5/// 6//. [1]/ |
[2]/ [2]/// [3]//. [2]/ [1]/ 6/. 6/// [1]:0.625 [3]/ | [2] - - -`;
const ending = `《6》 《5/ 6/》 《[1]》 《[2]》 | 《[3]/// [2]/// [3]/.》 《[1]/// 6:0.875》 《5 -》 |
《6》 《[1]/ 6/》 《5/ 6/》 《5》 | @rit 《[3] [2]》 @hold 《[1] [2]》 | 《[1] - - -》`;

export const everlastingRegretExample: ArrangerExampleSpec = {
  id: 'everlasting-regret',
  get title() { return t('arranger.example.changHenGeTitle'); },
  badge: 'JE · B2 · 84 BPM',
  get group() { return t('arranger.example.groupVocal'); },
  get credit() { return t('arranger.example.changHenGeCredit'); },
  notation: 'je',
  lyrics: `汉皇重色思倾国，御宇多年求不得。
杨家有女初长成，养在深闺人未识。
天生丽质难自弃，一朝选在君王侧。
回眸一笑百媚生，六宫粉黛无颜色。

临别殷勤重寄词，词中有誓两心知。
七月七日长生殿，夜半无人私语时。
在天愿作比翼鸟，在地愿为连理枝。
天长地久有时尽，此恨绵绵无绝期。`,
  tonic: 'B2',
  bpm: 84,
  beatsPerMeasure: 4,
  interludeInstrument: 'xiao',
  midiFile: '长恨歌.mid',
  readingOverrides: { 19: 'zhang3' },
  score: [opening, answer, opening, firstEnding, interlude, opening, answer, opening, ending].join(' |\n\n'),
};

export const melodyAndChordsExample: ArrangerExampleSpec = {
  id: 'melody-and-chords-midi',
  get title() { return t('arranger.example.midiDemoTitle'); },
  get badge() { return t('arranger.example.midiDemoBadge'); },
  get group() { return t('arranger.example.groupMidi'); },
  notation: 'je',
  lyrics: '',
  tonic: 'C3',
  bpm: 92,
  beatsPerMeasure: 4,
  midiFile: '逐字旋律与和弦.mid',
  midiOnly: true,
  score: '',
};

export const guanShanJiuExample: ArrangerExampleSpec = {
  id: 'guanshanjiu',
  get title() { return t('arranger.example.guanShanJiuTitle'); },
  get badge() { return t('arranger.example.guanShanJiuBadge'); },
  get group() { return t('arranger.example.groupProject'); },
  get credit() { return t('arranger.example.guanShanJiuCredit'); },
  notation: 'je',
  lyrics: '',
  tonic: 'C3',
  bpm: 84,
  beatsPerMeasure: 4,
  vcprojFile: 'guanshanjiu.vcproj',
  score: '',
};

export const biShangGuanExample: ArrangerExampleSpec = {
  id: 'bishangguan',
  get title() { return t('arranger.example.biShangGuanTitle'); },
  get badge() { return t('arranger.example.biShangGuanBadge'); },
  get group() { return t('arranger.example.groupProject'); },
  get credit() { return t('arranger.example.biShangGuanCredit'); },
  notation: 'je',
  lyrics: '',
  tonic: 'F3',
  bpm: 68,
  beatsPerMeasure: 4,
  vcprojFile: 'bishangguan.vcproj',
  score: '',
};

/** Extract the v2 arranger state payload from a parsed `.vcproj` project JSON object. */
export function extractArrangementStateFromVcproj(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const arrangements = (raw as { arrangements?: unknown }).arrangements;
  if (!arrangements || typeof arrangements !== 'object' || Array.isArray(arrangements)) return null;
  for (const record of Object.values(arrangements as Record<string, unknown>)) {
    if (!record || typeof record !== 'object') continue;
    const rec = record as { version?: unknown; state?: unknown };
    if (rec.version !== 2 || !rec.state || typeof rec.state !== 'object') continue;
    const state = rec.state as Record<string, unknown>;
    if (Array.isArray(state.parts) && state.parts.length > 0 && Number.isFinite(state.bpm)) {
      return state;
    }
  }
  return null;
}

export { pipaXingExample };

export const DEFAULT_ARRANGER_EXAMPLE: ArrangerExampleSpec = pipaXingExample;

/** Built-in arranger examples shown in the example picker dropdown. First entry is the default demo. */
export const ARRANGER_EXAMPLES: readonly ArrangerExampleSpec[] = [
  pipaXingExample,
  everlastingRegretExample,
  guanShanJiuExample,
  biShangGuanExample,
  melodyAndChordsExample,
];

export function getArrangerExample(id?: string): ArrangerExampleSpec | undefined {
  if (!id) return undefined;
  return ARRANGER_EXAMPLES.find((item) => item.id === id);
}

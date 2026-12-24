import { gunzipSync } from 'fflate';
import ArticulationWorker from './browser-ipa2tract.worker?worker';
import { synthesisWorkerCall } from './browser-synthesis-worker';
import type { SynthesisInfo } from '@/stores/workbench';
import { browserModelBytes, browserModelCatalog } from './browser-models';
import { trackForegroundModelAction } from './browser-model-activity';

export interface BrowserArticulationSpan {
  start_frame: number;
  end_frame: number;
  ipa: string;
  phase?: string;
}

export interface BrowserArticulation {
  rows: number[][];
  m33Phys?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
  visualTract19?: number[][];
  visualLarynxHeight?: number[];
  visualManualRoot?: boolean[];
  pressure: number[];
  articulationSpans: BrowserArticulationSpan[];
  physicalControls?: Record<string, unknown>;
  metadata: {
    articulation_model: string;
    articulation_model_dims?: number;
    articulation_frames_50hz: number;
    missing_recorded_articulation?: string[];
    recorded_articulation?: SynthesisInfo['recordedArticulation'];
    protected_ipa_poses?: string[];
    visual_retargeting_applied?: boolean;
  };
}

let prepareReady: Promise<void> | undefined;
const predict = synthesisWorkerCall<
  { operation: 'poses' | 'trajectory' | 'prepare'; payloadJson: string; includePhysicalControls?: boolean },
  BrowserArticulation | { poses: number[][] } | { ready: true }
>(
  () => new ArticulationWorker(),
  'IPA2Tract-Lite',
  () => { prepareReady = undefined; },
  true,
  true,
);

export async function predictBrowserArticulation(payload: Record<string, unknown>, signal?: AbortSignal): Promise<BrowserArticulation> {
  return await trackForegroundModelAction('IPA 协同构音规划', async () => {
    const result = await predict({ operation: 'trajectory', payloadJson: JSON.stringify(payload) }, signal);
    if (!('rows' in result)) throw new Error('IPA2Tract-Lite 未返回协同构音轨。');
    return result;
  });
}

export async function predictBrowserPhysicalArticulation(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<BrowserArticulation | undefined> {
  return await trackForegroundModelAction('VTL 物理构音规划', async () => {
    const models = await browserModelCatalog();
    signal?.throwIfAborted();
    if (!models['IPA2Tract-Lite'] || !models['Tract2Area-Proxy'] || !models['canonical-m33-poses-narrow']) return undefined;
    const result = await predict({ operation: 'trajectory', payloadJson: JSON.stringify(payload), includePhysicalControls: true }, signal);
    if (!('rows' in result) || !result.physicalControls) throw new Error('IPA2Tract-Lite 未返回 VTL 物理控制轨。');
    return result;
  });
}

type DefaultPhone = { ipa: string; closure: boolean };
type DefaultPoseTable = Map<string, [number[], number[]]>;
let lookupReady: Promise<DefaultPoseTable | undefined> | undefined;

function poseTable(): Promise<DefaultPoseTable | undefined> {
  lookupReady ??= (async () => {
    const catalog = await browserModelCatalog();
    if (!catalog['canonical-m33-poses-narrow']) throw new Error('IPA2Tract-Lite 默认构型库不可用');
    if (!catalog['default-ipa-poses']) return undefined;
    const raw = await browserModelBytes('default-ipa-poses');
    const poses = JSON.parse(new TextDecoder().decode(gunzipSync(raw))) as Record<string, [number[], number[]]>;
    return new Map(Object.entries(poses));
  })().catch((error) => {
    lookupReady = undefined;
    throw error;
  });
  return lookupReady;
}

export function prepareBrowserIpaArticulation(): Promise<void> {
  if (prepareReady) return prepareReady;
  const pending = (async () => {
    const catalog = await browserModelCatalog();
    if (!catalog['IPA2Tract-Lite'] || !catalog['Tract2Area-Proxy'] || !catalog['canonical-m33-poses-narrow']) return;
    void poseTable().catch(() => {});
    await predict({ operation: 'prepare', payloadJson: '{}' });
  })().catch((error) => {
    if (prepareReady === pending) prepareReady = undefined;
    throw error;
  });
  prepareReady = pending;
  return pending;
}

const VFPACK_KEY_ALIASES: Readonly<Record<string, string>> = {
  'm̊': 'm̥',
  'n̊': 'n̥',
  'ŋ̥': 'ŋ̊',
  'l̊': 'l̥',
  'r̊': 'r̥',
  'e˔': 'e̝',
  'e˕': 'e̞',
  'o˔': 'o̝',
  'o˕': 'o̞',
};

const VFPACK_MARK_EQUIV: Readonly<Record<string, string>> = {
  '˔': '\u031d',
  '˕': '\u031e',
  '˖': '\u031f',
  '˗': '\u0320',
  '˒': '\u0339',
  '˓': '\u031c',
  '\u0357': '\u0339',
  '\u0351': '\u031c',
  '˚': '\u0325',
  'ˬ': '\u032c',
  '˘': '',
  '\u0306': '',
  '\u0300': '',
  '\u0301': '',
  '\u0302': '',
  '\u0304': '',
  '\u030b': '',
  '\u030c': '',
  '\u030f': '',
  '\u1dc4': '',
  '\u1dc5': '',
  '\u1dc6': '',
  '\u1dc7': '',
  '\u1dc8': '',
  '\u1dc9': '',
  'ː': '',
  'ˑ': '',
  'ˈ': '',
  'ˌ': '',
};

export function lookupVfpackPose(table: DefaultPoseTable | undefined, rawIpa: string): [number[], number[]] | undefined {
  if (!table) return undefined;
  const direct = table.get(rawIpa);
  if (direct) return direct;
  const nfc = rawIpa.normalize('NFC');
  const nfcHit = table.get(nfc);
  if (nfcHit) return nfcHit;
  const directAlias = VFPACK_KEY_ALIASES[nfc];
  if (directAlias) {
    const aliasHit = table.get(directAlias);
    if (aliasHit) return aliasHit;
  }
  const hasCedilla = nfc.includes('ç');
  const protectedSrc = hasCedilla ? nfc.replaceAll('ç', '\ue000') : nfc;
  const mapped = Array.from(protectedSrc.normalize('NFD'), (ch) => VFPACK_MARK_EQUIV[ch] ?? ch)
    .join('')
    .replaceAll('\ue000', 'ç')
    .normalize('NFC');
  return table.get(mapped) ?? table.get(VFPACK_KEY_ALIASES[mapped] ?? '');
}

export async function loadBrowserModelDefaultIpaPoses(
  phones: DefaultPhone[],
  signal?: AbortSignal,
): Promise<number[][]> {
  if (!Array.isArray(phones) || phones.length < 1 || phones.length > 1024) {
    throw new Error('默认构型查询需要 1–1024 个音素');
  }
  if (phones.some((phone) => !phone || typeof phone.ipa !== 'string'
    || !phone.ipa.length || [...phone.ipa].length > 64 || typeof phone.closure !== 'boolean')) {
    throw new Error('默认构型查询需要 IPA 和闭塞状态');
  }

  return await trackForegroundModelAction('音标默认构型加载', async () => {
    signal?.throwIfAborted();
    const table = await poseTable();
    signal?.throwIfAborted();
    const poses = phones.map(phone => lookupVfpackPose(table, phone.ipa)?.[Number(phone.closure)].slice());
    const misses: { index: number; phone: DefaultPhone }[] = [];
    poses.forEach((pose, index) => { if (!pose) misses.push({ index, phone: phones[index] }); });
    if (misses.length) {
      const result = await predict({ operation: 'poses', payloadJson: JSON.stringify({ phones: misses.map(item => item.phone) }) }, signal);
      if (!('poses' in result) || result.poses.length !== misses.length) {
        throw new Error('IPA2Tract-Lite 未返回默认构型。');
      }
      misses.forEach(({ index }, offset) => { poses[index] = result.poses[offset]; });
    }
    return poses as number[][];
  });
}

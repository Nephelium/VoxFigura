import { affricateEquivalenceVariants, canonicalizeAffricateIpa, normalizedPhone, stripIpaToneDiacritics } from './ipa-segments';
import { ref, shallowRef } from 'vue';

export const RECORDED_IPA_SET_ID = 'recorded-default';
const storageKey = 'vocalcut.ipaPoseSets.v1';
export interface IpaPoseSet {
  id: string;
  name: string;
  poses: Record<string, number[]>;
  protectedPhones?: string[];
  modifiedPhones?: string[];
}
type StoredSets = { selected: string; sets: IpaPoseSet[] };
const defaults: StoredSets = { selected: RECORDED_IPA_SET_ID, sets: [] };

export function ipaPoseKey(symbol: string): string {
  return stripIpaToneDiacritics(normalizedPhone(symbol))
    .replace(/[\s͜͢͡]/gu, '')
    .replaceAll('g', 'ɡ')
    .replaceAll('̊', '̥');
}
function validPose(params: unknown): params is number[] {
  return Array.isArray(params) && params.length === 19 && params.every(value => Number.isFinite(value));
}
function read(): StoredSets {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) ?? '{}') }; }
  catch { return defaults; }
}
const stored = read();
export const selectedIpaPoseSetId = ref(stored.selected);
export const ipaPoseSetRevision = ref(0);
export const ipaPoseSets = shallowRef<IpaPoseSet[]>([
  { id: RECORDED_IPA_SET_ID, name: '默认实录反演构型（只读）', poses: {} }, ...stored.sets,
]);
let loading: Promise<void> | undefined;

export function loadDefaultIpaPoses(): Promise<void> {
  loading ??= (async () => {
    let entries: { symbol: string; params: number[] }[];
    if (__APP_STATIC_WEB__) {
      const { browserModelBytes } = await import('./browser-models');
      entries = JSON.parse(new TextDecoder().decode(await browserModelBytes('ipa-recorded-poses')));
    } else {
      const response = await fetch('/api/models/ipa-references/poses', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('录音反演构型库不可用');
      entries = (await response.json()).poses;
    }
    const poses: Record<string, number[]> = {};
    for (const entry of entries) {
      const key = ipaPoseKey(entry.symbol);
      if (key && poses[key] === undefined && validPose(entry.params)) poses[key] = entry.params;
    }
    ipaPoseSets.value = ipaPoseSets.value.map(set => set.id === RECORDED_IPA_SET_ID ? { ...set, poses } : set);
  })().catch(() => { loading = undefined; });
  return loading;
}

function persist() {
  ipaPoseSetRevision.value++;
  const value: StoredSets = { selected: selectedIpaPoseSetId.value, sets: ipaPoseSets.value.filter(item => item.id !== RECORDED_IPA_SET_ID) };
  try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* session state is still available */ }
}

export function selectIpaPoseSet(id: string): void {
  if (!ipaPoseSets.value.some(set => set.id === id)) return;
  selectedIpaPoseSetId.value = id;
  persist();
}

export function createIpaPoseSet(
  name: string,
  poses: Record<string, number[]> = {},
  protectedPhones: readonly string[] = [],
  modifiedPhones: readonly string[] = [],
): string | undefined {
  const trimmed = name.trim();
  if (!trimmed || ipaPoseSets.value.some(set => set.name === trimmed)) return;
  const id = crypto.randomUUID();
  const normalizedPoses = Object.fromEntries(Object.entries(poses).filter(([, pose]) => validPose(pose))
    .map(([symbol, pose]) => [ipaPoseKey(symbol), [...pose]]));
  ipaPoseSets.value = [...ipaPoseSets.value, {
    id, name: trimmed, poses: normalizedPoses,
    protectedPhones: [...new Set(protectedPhones.map(ipaPoseKey))].filter(key => validPose(normalizedPoses[key])),
    modifiedPhones: [...new Set(modifiedPhones.map(ipaPoseKey))].filter(key => validPose(normalizedPoses[key])),
  }];
  selectIpaPoseSet(id);
  return id;
}

export function renameIpaPoseSet(id: string, name: string): boolean {
  const trimmed = name.trim();
  if (id === RECORDED_IPA_SET_ID || !trimmed || !ipaPoseSets.value.some(item => item.id === id)
      || ipaPoseSets.value.some(item => item.name === trimmed && item.id !== id)) return false;
  ipaPoseSets.value = ipaPoseSets.value.map(item => item.id === id ? { ...item, name: trimmed } : item);
  persist();
  return true;
}

export function saveIpaPoseToSet(symbol: string, params: number[], id = selectedIpaPoseSetId.value): boolean {
  const key = ipaPoseKey(symbol);
  if (!key || id === RECORDED_IPA_SET_ID || !validPose(params) || !ipaPoseSets.value.some(set => set.id === id)) return false;
  ipaPoseSets.value = ipaPoseSets.value.map(set => {
    if (set.id !== id) return set;
    const mod = new Set(set.modifiedPhones ?? []);
    mod.add(key);
    return { ...set, poses: { ...set.poses, [key]: [...params] }, modifiedPhones: [...mod] };
  });
  persist();
  return true;
}

export function resetIpaPoseInSet(symbol: string, id = selectedIpaPoseSetId.value): boolean {
  const key = ipaPoseKey(symbol);
  if (!key || id === RECORDED_IPA_SET_ID) return false;
  const target = ipaPoseSets.value.find(set => set.id === id);
  if (!target) return false;
  const defaultPose = ipaPoseSets.value[0]?.poses[key];
  const nextPoses = { ...target.poses };
  if (validPose(defaultPose)) {
    nextPoses[key] = [...defaultPose];
  } else {
    delete nextPoses[key];
  }
  const nextProtected = target.protectedPhones?.filter(item => item !== key);
  const nextModified = target.modifiedPhones?.filter(item => item !== key);
  ipaPoseSets.value = ipaPoseSets.value.map(set =>
    set.id === id ? { ...set, poses: nextPoses, protectedPhones: nextProtected, modifiedPhones: nextModified } : set,
  );
  persist();
  return true;
}

function directAndAliasPoseKeys(symbol: string): string[] {
  const exact = ipaPoseKey(symbol);
  if (!exact) return [];
  const noLen = exact.replace(/[ːˑ]/gu, '');
  const out: string[] = [];
  const push = (key: string) => {
    if (key && !out.includes(key)) out.push(key);
  };
  for (const k of [exact, noLen]) {
    if (!k) continue;
    push(k);
    push(canonicalizeAffricateIpa(k));
    const alias = POSE_KEY_ALIASES[k];
    if (alias) push(alias);
    for (const v of affricateEquivalenceVariants(k)) {
      push(ipaPoseKey(v));
    }
  }
  return out;
}

export function getProtectedIpaPose(symbol: string, id = selectedIpaPoseSetId.value): number[] | undefined {
  const set = ipaPoseSets.value.find(item => item.id === id && item.id !== RECORDED_IPA_SET_ID);
  if (!set?.protectedPhones?.length) return undefined;
  for (const key of directAndAliasPoseKeys(symbol)) {
    if (set.protectedPhones.includes(key) && validPose(set.poses[key])) return set.poses[key];
  }
  return undefined;
}

/**
 * True when the active pose set is a user custom set and the user has explicitly modified or
 * protected this IPA symbol's pose (so `auto` mode honors the user's custom articulation for
 * this specific phone without forcing static poses onto unedited phones).
 */
export function isUserModifiedIpaPose(symbol: string, id = selectedIpaPoseSetId.value): boolean {
  if (id === RECORDED_IPA_SET_ID) return false;
  const set = ipaPoseSets.value.find(item => item.id === id);
  if (!set) return false;
  const defaultPoses = ipaPoseSets.value[0]?.poses ?? {};
  const defaultLoaded = Object.keys(defaultPoses).length > 0;
  for (const key of directAndAliasPoseKeys(symbol)) {
    const custom = set.poses[key];
    if (!validPose(custom)) continue;
    if (set.protectedPhones?.includes(key) || set.modifiedPhones?.includes(key)) return true;
    if (!defaultLoaded) continue;
    const baseline = defaultPoses[key];
    if (!validPose(baseline)) return true;
    if (custom.some((val, idx) => Math.abs(val - baseline[idx]) > 1e-4)) return true;
  }
  return false;
}

export function getUserModifiedIpaPose(symbol: string, id = selectedIpaPoseSetId.value): number[] | undefined {
  if (id === RECORDED_IPA_SET_ID) return undefined;
  const set = ipaPoseSets.value.find(item => item.id === id);
  if (!set) return undefined;
  const defaultPoses = ipaPoseSets.value[0]?.poses ?? {};
  const defaultLoaded = Object.keys(defaultPoses).length > 0;
  for (const key of directAndAliasPoseKeys(symbol)) {
    const custom = set.poses[key];
    if (!validPose(custom)) continue;
    if (set.protectedPhones?.includes(key) || set.modifiedPhones?.includes(key)) return custom;
    if (!defaultLoaded) continue;
    const baseline = defaultPoses[key];
    if (!validPose(baseline) || custom.some((val, idx) => Math.abs(val - baseline[idx]) > 1e-4)) return custom;
  }
  return undefined;
}

export function setIpaPoseProtected(symbol: string, enabled: boolean, id = selectedIpaPoseSetId.value): boolean {
  const keys = directAndAliasPoseKeys(symbol);
  const set = ipaPoseSets.value.find(item => item.id === id && item.id !== RECORDED_IPA_SET_ID);
  if (!keys.length || !set) return false;
  const next = new Set(set.protectedPhones);
  if (enabled) {
    const hitKey = keys.find(k => validPose(set.poses[k]));
    if (!hitKey) return false;
    next.add(hitKey);
  } else {
    for (const k of keys) next.delete(k);
  }
  ipaPoseSets.value = ipaPoseSets.value.map(item => item === set ? { ...item, protectedPhones: [...next] } : item);
  persist();
  return true;
}

const POSE_KEY_ALIASES: Record<string, string> = {
  'tʂ': 'ʈʂ',
  'tʂʰ': 'ʈʂʰ',
  'tɕ': 'ȶɕ',
  'dʑ': 'ȡʑ',
  'dʐ': 'ɖʐ',
  'ɻ̩': 'ʅ',
  'ɻ̍': 'ʅ',
  'ɹ̠̩': 'ʅ',
  'ɹ̩̠': 'ʅ',
  'ɹ̠̍': 'ʅ',
  'ɹ̩': 'ɿ',
  'z̩': 'ɿ',
  'ʐ̩': 'ʅ',
  'a\u0308': 'ᴀ',
  'ä': 'ᴀ',
};

function candidatePoseKeys(symbol: string): string[] {
  const exact = ipaPoseKey(symbol);
  if (!exact) return [];
  const noLen = exact.replace(/[ːˑ̚ⁿˡ̩̯]/gu, '');
  const noSecondary = noLen.replace(/[\p{M}ʷꟹᵝʲᶨˠˤʶˀˁᵚᶤ˞ʼⁿˡᶣᶹᶿᵡᵠᵞᵟᵊ˔˕˖˗˓˒˘˚ˬ˭]/gu, '');
  const bare = noSecondary.replace(/[ʰʱ]/gu, '');
  const rawList = [exact, noLen, noSecondary, bare];
  const expanded: string[] = [];
  const push = (key: string) => {
    if (key && !expanded.includes(key)) expanded.push(key);
  };
  for (const k of rawList) {
    if (!k) continue;
    push(k);
    push(canonicalizeAffricateIpa(k));
    const alias = POSE_KEY_ALIASES[k];
    if (alias) push(alias);
    for (const v of affricateEquivalenceVariants(k)) {
      push(ipaPoseKey(v));
    }
  }
  return expanded;
}

export function getSelectedIpaPoseMatch(
  symbol: string,
  setId = selectedIpaPoseSetId.value,
): { params: number[]; matchedKey: string; exact: boolean } | undefined {
  const exact = ipaPoseKey(symbol);
  const exactEquivs = new Set(directAndAliasPoseKeys(exact));
  const candidates = candidatePoseKeys(symbol);
  if (!candidates.length) return undefined;
  const activeSet = ipaPoseSets.value.find(set => set.id === setId)?.poses;
  const recordedSet = ipaPoseSets.value[0]?.poses;
  for (const key of candidates) {
    if (activeSet?.[key] !== undefined) {
      return { params: activeSet[key], matchedKey: key, exact: exactEquivs.has(key) };
    }
  }
  for (const key of candidates) {
    if (recordedSet?.[key] !== undefined) {
      return { params: recordedSet[key], matchedKey: key, exact: exactEquivs.has(key) };
    }
  }
  return undefined;
}

export function getSelectedIpaPoseParams(symbol: string, setId = selectedIpaPoseSetId.value): number[] | undefined {
  return getSelectedIpaPoseMatch(symbol, setId)?.params;
}

export function duplicateActiveIpaPoseSet(name: string, sourceId = selectedIpaPoseSetId.value): string | undefined {
  const source = ipaPoseSets.value.find(set => set.id === sourceId) ?? ipaPoseSets.value[0];
  return createIpaPoseSet(name, source?.poses ?? {}, source?.protectedPhones, source?.modifiedPhones);
}

export function deleteIpaPoseSet(id: string): boolean {
  if (id === RECORDED_IPA_SET_ID || !ipaPoseSets.value.some(item => item.id === id)) return false;
  ipaPoseSets.value = ipaPoseSets.value.filter(item => item.id !== id);
  if (selectedIpaPoseSetId.value === id) {
    selectedIpaPoseSetId.value = RECORDED_IPA_SET_ID;
  }
  persist();
  return true;
}

for (const set of ipaPoseSets.value) {
  set.poses = Object.fromEntries(Object.entries(set.poses).map(([key, pose]) => [ipaPoseKey(key), pose]));
  if (Array.isArray(set.protectedPhones)) {
    set.protectedPhones = [...new Set(set.protectedPhones.filter(key => typeof key === 'string').map(ipaPoseKey))]
      .filter(key => validPose(set.poses[key]));
  } else {
    set.protectedPhones = undefined;
  }
}
if (typeof window !== 'undefined') void loadDefaultIpaPoses();

export function prepareModelDefaultIpaSynthesis(): void {
  if (__APP_STATIC_WEB__) {
    void import('./browser-ipa2tract').then(({ prepareBrowserIpaArticulation }) => prepareBrowserIpaArticulation()).catch(() => {});
  }
}

export async function loadModelDefaultIpaPoses(phones: { ipa: string; closure: boolean }[]): Promise<number[][]> {
  if (__APP_STATIC_WEB__) {
    const { loadBrowserModelDefaultIpaPoses } = await import('./browser-ipa2tract');
    return loadBrowserModelDefaultIpaPoses(phones, AbortSignal.timeout(60_000));
  }
  const response = await fetch('/api/models/ipa-default-poses', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phones }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json() as { poses?: number[][]; hint?: string };
  if (!response.ok || data.poses?.length !== phones.length || !data.poses.every(validPose))
    throw new Error(data.hint ?? '无法读取 IPA2Tract-Lite 默认构型');
  return data.poses;
}

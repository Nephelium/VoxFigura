import { editionReferences } from '@vocalcut/edition';
import { currentLocale, t } from '@/i18n';
import creditsCatalog from '../../website/credits/data/credits-catalog.json';
import { APP_REFERENCE_META } from './references-app-meta';

export type CreditsCategoryId = 'references' | 'models' | 'software' | 'corpora' | 'fonts';
type CatalogLocale = 'zh-CN' | 'en' | 'ja';

export interface ReferenceLink {
  readonly kind: string;
  readonly label: string;
  readonly url: string;
}

export interface MethodReference {
  id: string;
  category: CreditsCategoryId;
  subgroup: string;
  year: string;
  title: string;
  modules: string[];
  importance?: number;
  acknowledgement_group: 'software' | 'academic' | string;
  authors: string;
  license: string;
  licenseGroups: string[];
  urls: Record<string, string>;
  links: ReadonlyArray<ReferenceLink>;
  citation: string;
  bibtexKey: string;
  bibtex: string;
  reference_note: string;
}

interface CatalogTriText {
  'zh-CN': string;
  en: string;
  ja: string;
}

interface CatalogItemRaw {
  id: string;
  category: CreditsCategoryId;
  subgroup: string;
  year: string;
  title: CatalogTriText;
  authors: CatalogTriText;
  license: string;
  licenseGroups: string[];
  role: CatalogTriText;
  citation: string;
  bibtexKey: string;
  bibtex: string;
  links: Array<{ kind: string; url: string }>;
}

function activeCatalogLocale(): CatalogLocale {
  const loc = currentLocale.value;
  if (loc === 'en' || loc === 'ja') return loc;
  return 'zh-CN';
}

function pickTriText(text: CatalogTriText | undefined): string {
  if (!text) return '';
  const loc = activeCatalogLocale();
  return text[loc] || text['zh-CN'] || text.en || '';
}

export const CREDITS_CATEGORIES: ReadonlyArray<{
  readonly id: CreditsCategoryId;
  readonly num: string;
  readonly label: string;
  readonly title: string;
}> = creditsCatalog.categories.map((cat) => ({
  id: cat.id as CreditsCategoryId,
  num: cat.num,
  get label() {
    return pickTriText(cat.navLabel as CatalogTriText);
  },
  get title() {
    return pickTriText(cat.title as CatalogTriText);
  },
}));

const CATEGORY_MAP = new Map<string, CatalogTriText>(
  creditsCatalog.categories.map((c) => [c.id, c.navLabel as CatalogTriText]),
);

const SUBGROUP_MAP = creditsCatalog.subgroups as Record<string, CatalogTriText>;

export function getCreditsCategoryLabel(categoryId: string): string {
  return pickTriText(CATEGORY_MAP.get(categoryId)) || categoryId;
}

export function getCreditsSubgroupLabel(subgroupId: string): string {
  return pickTriText(SUBGROUP_MAP[subgroupId]) || subgroupId;
}

export function getCreditsLinkLabel(kind: string): string {
  const loc = activeCatalogLocale();
  const ui = creditsCatalog.ui[loc] as { linkLabels?: Record<string, string> } | undefined;
  return ui?.linkLabels?.[kind] || kind;
}

export function getLocalizedReferenceModule(moduleName: string): string {
  switch (moduleName) {
    case '核心引擎与模型': return t('modal.ref.modCoreEngine');
    case '工作台与基础架构': return t('modal.ref.modWorkbenchInfra');
    case '语音合成': return t('nav.main.label');
    case '国际音标表 Plus': return t('nav.ipa.label');
    case '声道动态重建': return t('nav.m27.label');
    case '发声调音台': return t('nav.mixer.label');
    case '声道连续统': return t('nav.continuum.label');
    case '发音词典管理': return t('nav.dialect.label');
    case '编曲': return t('nav.arranger.label');
    case '剪辑': return t('nav.stage.label');
    case '发音卡工坊': return t('app.asyncCardStudioLabel');
    case '发音探索': return t('nav.explore.label');
    default: return moduleName;
  }
}

export function getLocalizedReferenceUrlLabel(label: string): string {
  return getCreditsLinkLabel(label);
}

export function getLocalizedReferenceNote(ref: Pick<MethodReference, 'id' | 'reference_note'>): string {
  return ref.reference_note || '';
}

function buildUrlsRecord(rawLinks: ReadonlyArray<{ kind: string; url: string }>): Record<string, string> {
  const urls: Record<string, string> = {};
  const counts = new Map<string, number>();
  for (const lnk of rawLinks) {
    const base = getCreditsLinkLabel(lnk.kind);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    urls[n === 1 ? base : `${base} (${n})`] = lnk.url;
  }
  return urls;
}

function buildReferenceFromCatalog(raw: CatalogItemRaw): MethodReference {
  const meta = APP_REFERENCE_META[raw.id];
  const modules = meta ? [...meta.modules] : ['工作台与基础架构'];
  const importance = meta ? meta.importance : 50;
  const links: ReadonlyArray<ReferenceLink> = raw.links.map((lnk) => ({
    kind: lnk.kind,
    url: lnk.url,
    get label() {
      return getCreditsLinkLabel(lnk.kind);
    },
  }));
  return {
    id: raw.id,
    category: raw.category,
    subgroup: raw.subgroup,
    year: raw.year,
    modules,
    importance,
    acknowledgement_group: raw.category === 'references' ? 'academic' : 'software',
    license: raw.license,
    licenseGroups: [...raw.licenseGroups],
    citation: raw.citation,
    bibtexKey: raw.bibtexKey,
    bibtex: raw.bibtex,
    links,
    get title() {
      return pickTriText(raw.title);
    },
    get authors() {
      return pickTriText(raw.authors);
    },
    get reference_note() {
      return pickTriText(raw.role);
    },
    get urls() {
      return buildUrlsRecord(raw.links);
    },
  };
}

export const METHOD_REFERENCES: MethodReference[] = [
  ...(creditsCatalog.items as CatalogItemRaw[]).map(buildReferenceFromCatalog),
  ...editionReferences,
].sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0));

export function getLocalizedMethodReferences(): MethodReference[] {
  return METHOD_REFERENCES;
}

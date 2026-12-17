import { t } from '@/i18n';

interface ExportHelp {
  readonly format: string;
  readonly data: readonly string[];
  readonly use: string;
  readonly reimport: string;
}

interface ExportOption {
  readonly kind: string;
  readonly suffix: string;
  readonly badge: string;
  readonly label: string;
  readonly detail: string;
  readonly help: ExportHelp;
}

export const exportOptions = [
  {
    kind: 'mid',
    suffix: 'mid',
    badge: 'mid',
    get label() { return t('exportOpt.mid.label'); },
    get detail() { return t('exportOpt.mid.detail'); },
    help: {
      get format() { return t('exportOpt.mid.format'); },
      get data() { return [t('exportOpt.mid.data1'), t('exportOpt.mid.data2')]; },
      get use() { return t('exportOpt.mid.use'); },
      get reimport() { return t('exportOpt.mid.reimport'); },
    },
  },
  {
    kind: 'vsqx',
    suffix: 'vsqx',
    badge: 'vsqx',
    get label() { return t('exportOpt.vsqx.label'); },
    get detail() { return t('exportOpt.vsqx.detail'); },
    help: {
      get format() { return t('exportOpt.vsqx.format'); },
      get data() { return [t('exportOpt.vsqx.data1'), t('exportOpt.vsqx.data2')]; },
      get use() { return t('exportOpt.vsqx.use'); },
      get reimport() { return t('exportOpt.vsqx.reimport'); },
    },
  },
  {
    kind: 'svp',
    suffix: 'svp',
    badge: 'svp',
    get label() { return t('exportOpt.svp.label'); },
    get detail() { return t('exportOpt.svp.detail'); },
    help: {
      get format() { return t('exportOpt.svp.format'); },
      get data() { return [t('exportOpt.svp.data1'), t('exportOpt.svp.data2')]; },
      get use() { return t('exportOpt.svp.use'); },
      get reimport() { return t('exportOpt.svp.reimport'); },
    },
  },
  {
    kind: 'vcproj',
    suffix: 'vcproj',
    badge: 'vcproj',
    get label() { return t('exportOpt.vcproj.label'); },
    get detail() { return t('exportOpt.vcproj.detail'); },
    help: {
      get format() { return t('exportOpt.vcproj.format'); },
      get data() { return [t('exportOpt.vcproj.data1'), t('exportOpt.vcproj.data2'), t('exportOpt.vcproj.data3')]; },
      get use() { return t('exportOpt.vcproj.use'); },
      get reimport() { return t('exportOpt.vcproj.reimport'); },
    },
  },
  {
    kind: 'srt',
    suffix: 'srt',
    badge: 'srt',
    get label() { return t('exportOpt.srt.label'); },
    get detail() { return t('exportOpt.srt.detail'); },
    help: {
      get format() { return t('exportOpt.srt.format'); },
      get data() { return [t('exportOpt.srt.data1')]; },
      get use() { return t('exportOpt.srt.use'); },
      get reimport() { return t('exportOpt.srt.reimport'); },
    },
  },
  {
    kind: 'ass',
    suffix: 'ass',
    badge: 'ass',
    get label() { return t('exportOpt.ass.label'); },
    get detail() { return t('exportOpt.ass.detail'); },
    help: {
      get format() { return t('exportOpt.ass.format'); },
      get data() { return [t('exportOpt.ass.data1')]; },
      get use() { return t('exportOpt.ass.use'); },
      get reimport() { return t('exportOpt.ass.reimport'); },
    },
  },
  {
    kind: 'textgrid',
    suffix: 'TextGrid',
    badge: 'TextGrid',
    get label() { return t('exportOpt.textgrid.label'); },
    get detail() { return t('exportOpt.textgrid.detail'); },
    help: {
      get format() { return t('exportOpt.textgrid.format'); },
      get data() { return [t('exportOpt.textgrid.data1')]; },
      get use() { return t('exportOpt.textgrid.use'); },
      get reimport() { return t('exportOpt.textgrid.reimport'); },
    },
  },
  {
    kind: 'pitchtier',
    suffix: 'PitchTier',
    badge: 'PitchTier',
    get label() { return t('exportOpt.pitchtier.label'); },
    get detail() { return t('exportOpt.pitchtier.detail'); },
    help: {
      get format() { return t('exportOpt.pitchtier.format'); },
      get data() { return [t('exportOpt.pitchtier.data1')]; },
      get use() { return t('exportOpt.pitchtier.use'); },
      get reimport() { return t('exportOpt.pitchtier.reimport'); },
    },
  },
  {
    kind: 'csv_50hz',
    suffix: '50hz.csv',
    badge: 'CSV·50Hz',
    get label() { return t('exportOpt.csv_50hz.label'); },
    get detail() { return t('exportOpt.csv_50hz.detail'); },
    help: {
      get format() { return t('exportOpt.csv_50hz.format'); },
      get data() { return [t('exportOpt.csv_50hz.data1'), t('exportOpt.csv_50hz.data2')]; },
      get use() { return t('exportOpt.csv_50hz.use'); },
      get reimport() { return t('exportOpt.csv_50hz.reimport'); },
    },
  },
  {
    kind: 'csv_norm10',
    suffix: 'norm10.csv',
    badge: 'CSV·u10',
    get label() { return t('exportOpt.csv_norm10.label'); },
    get detail() { return t('exportOpt.csv_norm10.detail'); },
    help: {
      get format() { return t('exportOpt.csv_norm10.format'); },
      get data() { return [t('exportOpt.csv_norm10.data1'), t('exportOpt.csv_norm10.data2')]; },
      get use() { return t('exportOpt.csv_norm10.use'); },
      get reimport() { return t('exportOpt.csv_norm10.reimport'); },
    },
  },
  {
    kind: 'csv',
    suffix: 'csv',
    get badge() { return t('exportOpt.csv.badge'); },
    get label() { return t('exportOpt.csv.label'); },
    get detail() { return t('exportOpt.csv.detail'); },
    help: {
      get format() { return t('exportOpt.csv.format'); },
      get data() { return [t('exportOpt.csv.data1')]; },
      get use() { return t('exportOpt.csv.use'); },
      get reimport() { return t('exportOpt.csv.reimport'); },
    },
  },
  {
    kind: 'wav',
    suffix: 'wav',
    badge: 'wav',
    get label() { return t('exportOpt.wav.label'); },
    get detail() { return t('exportOpt.wav.detail'); },
    help: {
      get format() { return t('exportOpt.wav.format'); },
      get data() { return [t('exportOpt.wav.data1')]; },
      get use() { return t('exportOpt.wav.use'); },
      get reimport() { return t('exportOpt.wav.reimport'); },
    },
  },
] as const satisfies readonly ExportOption[];

export type ExportOptionEntry = typeof exportOptions[number];

import { t } from '@/i18n';
import type { ExploreDocument } from './explore-content';
import { sanitizeExploreHtml } from './explore-content';

export const CURATED_NARROW_IPA_DEMO_ID = 'curated:narrow-ipa-demo';
export const CURATED_WORLD_LANGUAGES_DEMO_ID = 'curated:world-languages-narrow';
export const CURATED_TOUR_VOQS_IPA = 'ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}';
export const CURATED_TOUR_FRENCH_IPA = 'ʒə vudʁɛ yn baɡɛt';

interface CuratedSeed {
  id: string;
  title: string;
  subtitle: string;
  format?: ExploreDocument['format'];
  paragraphs: string[];
  table?: {
    headers: string[];
    rows: string[][];
    ipaColumnIndices: number[];
  };
}

function buildCuratedSeeds(): CuratedSeed[] {
  return [
    {
      id: CURATED_NARROW_IPA_DEMO_ID,
      title: t('explore.sample.showcase.doc1.title'),
      subtitle: t('explore.sample.showcase.doc1.subtitle'),
      paragraphs: [
        t('explore.sample.showcase.doc1.p1'),
        t('explore.sample.showcase.doc1.p2'),
        t('explore.sample.showcase.doc1.p3'),
        t('explore.sample.showcase.doc1.p4'),
      ],
    },
    {
      id: 'curated:voqs-phonation',
      title: t('explore.sample.showcase.doc2.title'),
      subtitle: t('explore.sample.showcase.doc2.subtitle'),
      paragraphs: [
        t('explore.sample.showcase.doc2.p1'),
        t('explore.sample.showcase.doc2.p2'),
        t('explore.sample.showcase.doc2.p3'),
        t('explore.sample.showcase.doc2.p4'),
      ],
    },
    {
      id: 'curated:chinese-dialects-narrow',
      title: t('explore.sample.showcase.doc3.title'),
      subtitle: t('explore.sample.showcase.doc3.subtitle'),
      paragraphs: [
        t('explore.sample.showcase.doc3.p1'),
        t('explore.sample.showcase.doc3.p2'),
        t('explore.sample.showcase.doc3.p3'),
        t('explore.sample.showcase.doc3.p4'),
        t('explore.sample.showcase.doc3.p5'),
      ],
    },
    {
      id: CURATED_WORLD_LANGUAGES_DEMO_ID,
      title: t('explore.sample.showcase.doc4.title'),
      subtitle: t('explore.sample.showcase.doc4.subtitle'),
      paragraphs: [
        t('explore.sample.showcase.doc4.p1'),
        t('explore.sample.showcase.doc4.p2'),
        t('explore.sample.showcase.doc4.p3'),
        t('explore.sample.showcase.doc4.p4'),
        t('explore.sample.showcase.doc4.p5'),
        t('explore.sample.showcase.doc4.p6'),
      ],
    },
    {
      id: 'curated:historical-dialect-table',
      title: t('explore.sample.showcase.doc5.title'),
      subtitle: t('explore.sample.showcase.doc5.subtitle'),
      format: 'table',
      paragraphs: [t('explore.sample.showcase.doc5.p1')],
      table: {
        headers: [
          t('explore.sample.showcase.doc5.h1'),
          t('explore.sample.showcase.doc5.h2'),
          t('explore.sample.showcase.doc5.h3'),
          t('explore.sample.showcase.doc5.h4'),
        ],
        rows: [
          [t('explore.sample.showcase.doc5.r1c1'), t('explore.sample.showcase.doc5.r1c2'), 'tʂʰwən⁵⁵', t('explore.sample.showcase.doc5.r1c4')],
          [t('explore.sample.showcase.doc5.r2c1'), t('explore.sample.showcase.doc5.r2c2'), 'swan⁵¹', t('explore.sample.showcase.doc5.r2c4')],
          [t('explore.sample.showcase.doc5.r3c1'), t('explore.sample.showcase.doc5.r3c2'), 'swɒn', t('explore.sample.showcase.doc5.r3c4')],
          [t('explore.sample.showcase.doc5.r4c1'), t('explore.sample.showcase.doc5.r4c2'), 'jɐt̚⁵ kɔː³³ jɐn²¹', t('explore.sample.showcase.doc5.r4c4')],
          [t('explore.sample.showcase.doc5.r5c1'), t('explore.sample.showcase.doc5.r5c2'), 'kˤron', t('explore.sample.showcase.doc5.r5c4')],
          [t('explore.sample.showcase.doc5.r6c1'), t('explore.sample.showcase.doc5.r6c2'), 'do̤ŋ²³', t('explore.sample.showcase.doc5.r6c4')],
          [t('explore.sample.showcase.doc5.r7c1'), t('explore.sample.showcase.doc5.r7c2'), 'paʁi', t('explore.sample.showcase.doc5.r7c4')],
        ],
        ipaColumnIndices: [2],
      },
    },
  ];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildCuratedExploreDocuments(): ExploreDocument[] {
  const seeds = buildCuratedSeeds();
  return seeds.map((seed, index) => {
    const rawHtml = seed.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    const html = typeof document !== 'undefined' ? sanitizeExploreHtml(rawHtml, { annotate: true }) : rawHtml;
    const sheets = seed.table
      ? [
          {
            name: t('explore.sample.showcase.sheetName'),
            headers: [...seed.table.headers],
            rows: seed.table.rows.map((r) => [...r]),
            ipaColumnIndices: [...seed.table.ipaColumnIndices],
            totalRows: seed.table.rows.length,
          },
        ]
      : undefined;
    return {
      id: seed.id,
      title: seed.title,
      subtitle: seed.subtitle,
      source: 'showcase',
      sourceLabel: t('explore.sample.showcase.sourceLabel', { index: index + 1, total: seeds.length }),
      format: seed.format ?? 'article',
      html,
      plainText: seed.paragraphs.join('\n\n'),
      sheets,
      customMarks: [],
      createdAt: index + 1,
    };
  });
}

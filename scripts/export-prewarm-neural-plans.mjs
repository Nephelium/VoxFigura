/**
 * Headless exporter that invokes VoxFigura's Speech Synthesis TypeScript compiler
 * (`buildAnnotationSynthesis`, `parseVoqsScopedText`, `buildSegmentsForSyllable`,
 * `buildSyllableQtaTargets`) via Vite SSR to emit exact M33 neural synthesis plans
 * for the prewarm audio examples used in the Usage Manual.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

async function main() {
  const outArg = process.argv[2];
  const server = await createServer({
    root: REPO_ROOT,
    configFile: false,
    envFile: false,
    appType: 'custom',
    logLevel: 'silent',
    define: {
      __APP_VERSION__: '"1.1.0"',
      __APP_STATIC_WEB__: 'false',
      __APP_EDITION__: '"public"',
      __APP_PORTABLE__: 'false',
    },
    resolve: {
      alias: {
        '@': path.join(REPO_ROOT, 'src'),
        '@vocalcut/edition': path.join(REPO_ROOT, 'src/editions/public.ts'),
        '@vocalcut/core': path.join(REPO_ROOT, 'packages/core-ts/src/index.ts'),
        '@vocalcut/g2p': path.join(REPO_ROOT, 'packages/g2p-ts/src/index.ts'),
        '@vocalcut/model-adapters': path.join(REPO_ROOT, 'packages/model-adapters/src/index.ts'),
      },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const core = await server.ssrLoadModule('@vocalcut/core');
    const workbench = await server.ssrLoadModule('@/stores/workbench');
    const annotationAudio = await server.ssrLoadModule('@/components/research/annotation-audio');
    const researchUtils = await server.ssrLoadModule('@/components/research/research-utils');
    const ipaSegments = await server.ssrLoadModule('@/data/ipa-segments');
    const voqsParser = await server.ssrLoadModule('@/data/voqs-parser');

    const { msToSamples } = core;
    const { createInitialProject, defaultTractParams, tractRecordToArray19 } = workbench;
    const { buildAnnotationSynthesis } = annotationAudio;
    const { buildSegmentsForSyllable } = researchUtils;
    const { buildSyllableQtaTargets } = ipaSegments;
    const { parseVoqsScopedText, buildPhonationAnchorsFromVoqsSyllables } = voqsParser;

    const DEFAULT_PRESSURE_ENV = [
      { u: 0, pressure_pa: 640 },
      { u: 0.35, pressure_pa: 840 },
      { u: 0.85, pressure_pa: 760 },
      { u: 1, pressure_pa: 500 },
    ];
    const neutralTract = tractRecordToArray19(defaultTractParams());

    const makeFallback = (refHz) => ({
      f0Hz: refHz,
      tract: neutralTract,
      releaseTract: neutralTract,
      lipWidth: 1,
      larynxHeight: 0,
    });

    const finalizePayload = (plan, totalSmp) => ({
      ...plan.value,
      speaker: 'JD2',
      synth_mode: 'neural',
      device: 'cpu',
      audio_gain: 'peak',
      return_control_track: true,
      sample_count: totalSmp,
      speaker_profile: 'default-male',
    });

    // 1. Cantonese checked syllable [sɐt̚⁵] (550 ms total)
    const buildCantoneseChecked = () => {
      const project = createInitialProject();
      const voiceId = project.voice_order[0];
      const refHz = project.voices[voiceId]?.f0_ref_hz ?? 165;
      const phonemes = ['s', 'ɐ', 't̚'];
      const phoneMs = [140, 160, 110];
      const leadSilMs = 60;
      const tailSilMs = 80;
      const sylStartSmp = msToSamples(leadSilMs);
      const sylEndSmp = msToSamples(leadSilMs + 410);
      const totalSmp = msToSamples(leadSilMs + 410 + tailSilMs);
      const sylId = 'prewarm_cantonese_checked';

      const segments = buildSegmentsForSyllable(sylId, phonemes, sylStartSmp, sylEndSmp, 'JD2', undefined, {
        speechPhoneMs: phoneMs,
      });
      const coda = segments[2];
      coda.stop_timing = {
        ...(coda.stop_timing ?? { auto_generated: true }),
        closure_ms: 109,
        release_ms: 1,
        aspiration_ms: 0,
        vot_ms: 1,
      };
      const targets = buildSyllableQtaTargets(sylId, sylStartSmp, sylEndSmp, {
        effectiveTone: '55',
        fRefHz: refHz,
        voiced: true,
        checked: true,
        voicedStartSmp: segments[1].start_smp,
      });

      const syllable = {
        id: sylId,
        text: '失',
        ipa: phonemes,
        start_smp: sylStartSmp,
        end_smp: sylEndSmp,
        nucleus_index: 1,
        anchor: { policy: 'speech_timing', lead_ms: 0, bias_ms: 0 },
        segments,
        targets,
        overrides: {
          poses: [],
          f0_resid: [],
          pressure: DEFAULT_PRESSURE_ENV,
          glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
        },
      };
      const clip = {
        id: 'clip_prewarm_cantonese_checked',
        kind: 'phrase',
        voice_id: voiceId,
        start_smp: 0,
        end_smp: totalSmp,
        source: { lyrics: '失', lang: 'zh' },
        syllable_order: [sylId],
        syllables: { [sylId]: syllable },
      };

      const plan = buildAnnotationSynthesis(
        project,
        clip,
        [],
        0,
        totalSmp,
        makeFallback(refHz),
        undefined,
        'model',
        undefined,
        'neural',
      );
      if (!plan.ok) {
        throw new Error(plan.error?.hint || 'Failed to build cantonese_checked plan');
      }
      return {
        case_id: 'cantonese_checked',
        title: '湾区粤语入声 [sɐt̚⁵]',
        payload: finalizePayload(plan, totalSmp),
      };
    };

    // Helper for 3-slice VoQS vowel sequences (1500 ms total)
    const buildVoqsSequenceCase = (caseId, title, clipId, slices) => {
      const project = createInitialProject();
      const voiceId = project.voice_order[0];
      const refHz = project.voices[voiceId]?.f0_ref_hz ?? 165;
      const totalSmp = msToSamples(1500);
      const phonemes = ['a'];

      const syllables = {};
      const syllableOrder = [];
      const anchorItems = [];

      for (const sl of slices) {
        const parsed = parseVoqsScopedText(sl.notation);
        const activeChunk = parsed.chunks.find((c) => c.text.trim().length > 0);
        const state = activeChunk?.state ?? null;
        const startSmp = msToSamples(sl.startMs);
        const endSmp = msToSamples(sl.endMs);
        const segments = buildSegmentsForSyllable(sl.id, phonemes, startSmp, endSmp, 'JD2', undefined, {
          speechPhoneMs: [sl.endMs - sl.startMs],
        });
        const targets = buildSyllableQtaTargets(sl.id, startSmp, endSmp, {
          effectiveTone: '33',
          fRefHz: refHz,
          voiced: true,
        });
        syllableOrder.push(sl.id);
        syllables[sl.id] = {
          id: sl.id,
          text: '啊',
          ipa: phonemes,
          start_smp: startSmp,
          end_smp: endSmp,
          nucleus_index: 0,
          anchor: { policy: 'speech_timing', lead_ms: 0, bias_ms: 0 },
          segments,
          targets,
          overrides: {
            poses: [],
            f0_resid: [],
            pressure: DEFAULT_PRESSURE_ENV,
            glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
          },
        };
        anchorItems.push({
          syllableId: sl.id,
          startSmp,
          endSmp,
          state,
        });
      }

      const anchors = buildPhonationAnchorsFromVoqsSyllables(anchorItems);
      const clip = {
        id: clipId,
        kind: 'phrase',
        voice_id: voiceId,
        start_smp: 0,
        end_smp: totalSmp,
        source: { lyrics: '啊', lang: 'zh' },
        syllable_order: syllableOrder,
        syllables,
      };

      const plan = buildAnnotationSynthesis(
        project,
        clip,
        anchors,
        0,
        totalSmp,
        makeFallback(refHz),
        undefined,
        'model',
        undefined,
        'neural',
      );
      if (!plan.ok) {
        throw new Error(plan.error?.hint || `Failed to build ${caseId} plan`);
      }
      return {
        case_id: caseId,
        title,
        payload: finalizePayload(plan, totalSmp),
      };
    };

    const cases = [
      buildCantoneseChecked(),
      buildVoqsSequenceCase(
        'creaky_vs_breathy',
        '嘎裂声 ↔ 常态 ↔ 气声',
        'clip_prewarm_creaky_vs_breathy',
        [
          { id: 'syl_creaky', startMs: 30, endMs: 520, notation: '{3V̰ [a˧˧] 3V̰}' },
          { id: 'syl_modal', startMs: 520, endMs: 1020, notation: '[a˧˧]' },
          { id: 'syl_breathy', startMs: 1020, endMs: 1470, notation: '{3V̤ [a˧˧] 3V̤}' },
        ],
      ),
      buildVoqsSequenceCase(
        'voqs_quality',
        'VoQS 音质符号对照',
        'clip_prewarm_voqs_quality',
        [
          { id: 'syl_modal', startMs: 30, endMs: 500, notation: '[a˧˧]' },
          { id: 'syl_pressed', startMs: 500, endMs: 1000, notation: '{3V͈ [a˧˧] 3V͈}' },
          { id: 'syl_falsetto', startMs: 1000, endMs: 1470, notation: '{3F [a˧˧] 3F}' },
        ],
      ),
    ];

    const json = JSON.stringify(cases);
    if (outArg) {
      fs.writeFileSync(path.resolve(outArg), json, 'utf8');
    } else {
      process.stdout.write(json);
    }
  } finally {
    await server.close();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

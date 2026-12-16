import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_BASE_PRESSURE_PA, DYNAMIC_STEP_PA, msToSamples } from '@vocalcut/core';
import { analyzeLyrics, applyMandarinReadingOverrides, midiHz, readingStandard } from '@/components/studio/arranger-edit';
import { parseScoreToEvents } from '@/components/studio/arranger-notation-sync';
import { compileArrangement } from '@/components/studio/arranger-compile';
import { everlastingRegretExample } from '@/components/studio/arranger-examples';
import { buildQuickIpaGroups, type QuickIpaCatalog } from '@/components/research/quick-ipa';
import { compileRuleSentenceSync } from '@/components/research/rule-sentence-compiler';
import {
  ALL_GUIDE_MODULES,
  GUIDE_OVERVIEW_GOALS,
  GUIDE_SHARED_APPENDICES,
  SHORTCUT_GROUPS,
  VOQS_14_LIST,
  getGuideModuleById,
} from './guide-content';
import {
  DEMO_CACHE_SCHEMA_VERSION,
  clearAllGuideDemoCache,
  deleteDemoCache,
  getGuideDemoCacheStats,
  loadDemoCache,
  saveDemoCache,
} from './guide-demo-cache';
import { computeCoarticulationBellBaseline, computeMainSynthesisPhysicsData } from './guide-charts';
import { computeDialectSandhiCases, detectAudioMimeType } from './guide-demo-runner';
import {
  ENGINE_LOADING_ENDPOINTS,
  EXCLUDED_CORPUS_HYGIENE_RULES,
  FRONTEND_AND_ROBUSTNESS_SPECS,
  FULL_CORPUS_INVENTORY,
  FULL_MODEL_ZOO,
  LOCAL_MODEL_SPECS,
  LOCAL_MODEL_TOTALS,
  MODEL_ARCHITECTURE_LAYERS,
  MODEL_TRAINING_RECIPES_DETAIL,
  ONNX_SLOT_CONTRACTS,
  REPORT_LIMITATIONS,
  RUNTIME_DSP_GUARD_SPECS,
  SELF_TRAINED_MODEL_SPECS,
  SELF_TRAINED_MODEL_TOTALS,
  SELF_TRAINED_ONNX_CONTRACTS,
  TRACT2AREA_ZONE_METRICS,
  buildTrainingReportMarkdown,
} from './model-training-report';

describe('Modular Guide & Technical Report Integrity', () => {
  it('provides concise, interactive, user-friendly docs for all 9 public modules', () => {
    const requiredPublicIds = [
      'main',
      'ipa',
      'm27',
      'mixer',
      'continuum',
      'dialect',
      'card',
      'arranger',
      'stage',
    ] as const;

    for (const id of requiredPublicIds) {
      const mod = getGuideModuleById(id);
      expect(mod).toBeDefined();
      expect(mod!.blueprintKey).toBe(id);
      expect(mod!.summary.length).toBeGreaterThanOrEqual(25);
      expect(mod!.summary.length).toBeLessThanOrEqual(160);
      expect(mod!.hotspots.length).toBeGreaterThanOrEqual(7);
      expect(mod!.goals.length).toBeGreaterThanOrEqual(3);
      expect(mod!.tips.length).toBeGreaterThanOrEqual(3);
      expect(mod!.shortcuts.length).toBeGreaterThanOrEqual(4);
      for (const spot of mod!.hotspots) {
        expect(spot.what.trim().length).toBeGreaterThan(8);
        expect(spot.example.trim().length).toBeGreaterThan(6);
      }
      for (const goal of mod!.goals) {
        expect(goal.steps.length).toBeGreaterThanOrEqual(2);
      }
    }

    const cardMod = getGuideModuleById('card')!;
    expect(cardMod.hasCardSandbox).toBe(true);
    expect(cardMod.demoSpec).toBeUndefined();
    expect(cardMod.jumpAction?.guideSection).toBe('guideRedlines');
    const cardSerialized = JSON.stringify(cardMod);
    expect(cardSerialized).not.toMatch(/知乎|刘看山|kanshan|zhida[-_]|\bzhihu\b/i);
    expect(cardSerialized).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);

    const stageMod = getGuideModuleById('stage')!;
    expect(stageMod.demoSpec?.kind).toBe('stage-cinema');
    expect(stageMod.demoSpec?.requiresEngine).toBe('none');
    expect(stageMod.demoSpec?.autoRun).toBe(true);
    expect(stageMod.hasEasingPlayground).toBe(true);
    // Verify real magnet shortcut fix (N is magnet, S is solo, M is mute)
    const stageSerialized = JSON.stringify(stageMod);
    expect(stageSerialized).toContain('磁吸');
    expect(stageSerialized).toContain('矢状面声道');

    const mainMod = getGuideModuleById('main')!;
    expect(mainMod.demoSpec?.kind).toBe('main-voqs');
    expect(mainMod.audioSamples?.length).toBeGreaterThanOrEqual(1);
    expect(mainMod.jumpAction?.guideSection).toBe('guideIpaVoqs');

    const ipaMod = getGuideModuleById('ipa')!;
    expect(ipaMod.demoSpec?.kind).toBe('ipa-rounding');
    expect(ipaMod.audioSamples?.length).toBeGreaterThanOrEqual(1);
    expect(ipaMod.summary).not.toContain('655 入口');

    const m27Mod = getGuideModuleById('m27')!;
    expect(m27Mod.demoSpec?.kind).toBe('m27-roundtrip');
    expect(m27Mod.audioSamples?.length).toBeGreaterThanOrEqual(1);
    expect(m27Mod.jumpAction?.guideSection).toBe('guideModelPlug');

    const mixerMod = getGuideModuleById('mixer')!;
    expect(mixerMod.demoSpec?.kind).toBe('mixer-phonation');
    expect(mixerMod.audioSamples?.length).toBeGreaterThanOrEqual(1);
    expect(mixerMod.jumpAction?.guideSection).toBe('guideIpaVoqs');

    const continuumMod = getGuideModuleById('continuum')!;
    expect(continuumMod.demoSpec?.kind).toBe('continuum-suan-swan');
    expect(continuumMod.audioSamples?.length).toBeGreaterThanOrEqual(1);

    const dialectMod = getGuideModuleById('dialect')!;
    expect(dialectMod.demoSpec?.requiresEngine).toBe('none');
    expect(dialectMod.demoSpec?.autoRun).toBe(true);
    expect(dialectMod.audioSamples?.length).toBeGreaterThanOrEqual(1);

    const arrangerMod = getGuideModuleById('arranger')!;
    expect(arrangerMod.hasNotationPlayground).toBe(true);
    expect(arrangerMod.demoSpec?.kind).toBe('arranger-prebeat');
    expect(arrangerMod.demoSpec?.autoRun).toBe(true);
    expect(arrangerMod.advanced?.items.join(' ')).toContain('CHIMERA');

    const uniqueIds = new Set(ALL_GUIDE_MODULES.map((m) => m.id));
    expect(uniqueIds.size).toBe(ALL_GUIDE_MODULES.length);
    expect(GUIDE_OVERVIEW_GOALS.length).toBe(ALL_GUIDE_MODULES.length);
    expect(GUIDE_SHARED_APPENDICES.length).toBe(3);
    expect(SHORTCUT_GROUPS.length).toBeGreaterThanOrEqual(6);
    expect(VOQS_14_LIST.length).toBe(14);
  });

  it('compiles real built-in Changhenge line with voiceless-only pre-beat scheduling and on-beat medials', async () => {
    const lyrics = '杨家有女初长成';
    const scoreText = '《6》 《5/ 6/》 《[1]》 《[2]》 | 《[3]/// [2]/// [3]/.》 《[1]/// 6:0.875》 《5 -》';
    expect(everlastingRegretExample.lyrics).toContain(lyrics);
    expect(everlastingRegretExample.score).toContain(scoreText);
    expect(everlastingRegretExample.readingOverrides?.[19]).toBe('zhang3');

    const rawRows = await analyzeLyrics(lyrics, readingStandard(), 'JD2', false);
    const maybeOverridden: unknown = applyMandarinReadingOverrides(rawRows, { 5: 'zhang3' }, readingStandard());
    const rows = Array.isArray(maybeOverridden) ? (maybeOverridden as typeof rawRows) : rawRows;
    expect(rows).toHaveLength(7);
    expect(rows[5].char).toBe('长');
    expect(rows[5].ipa).not.toContain('ʰ');
    const leadingSmp = msToSamples(105);
    const parsed = parseScoreToEvents(scoreText, rows, everlastingRegretExample.tonic, everlastingRegretExample.bpm, 'je', leadingSmp);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.events).toHaveLength(11);

    const rowIdxById = new Map(rows.map((r, i) => [r.id, i]));
    const notes = parsed.events.map((ev) => {
      const dynamic = Math.max(-3, Math.min(3, (ev.velocity - 86) / 14));
      return {
        rowIdx: rowIdxById.get(ev.lyricId!)!,
        hz: midiHz(ev.midi),
        startSmp: ev.startSmp,
        endSmp: ev.endSmp,
        dynamic,
        pressurePa: DEFAULT_BASE_PRESSURE_PA + DYNAMIC_STEP_PA * dynamic,
      };
    });
    const roll = {
      ok: true,
      issueMsg: '',
      voice: { rows, lyricsText: lyrics, fullScoreStr: scoreText },
      notes,
      endSmp: Math.max(...notes.map((n) => n.endSmp)),
    };
    const opts = {
      clipId: 'guide-test',
      speakerId: 'v1',
      speaker: 'JD2',
      bpm: everlastingRegretExample.bpm,
      tonic: everlastingRegretExample.tonic,
      referenceHz: 165,
      leadMs: 75,
      biasMs: 0,
      dampingRate: 32,
      vibrato: true,
    };

    const onRes = compileArrangement(roll, { ...opts, leadEnabled: true });
    const offRes = compileArrangement(roll, { ...opts, leadEnabled: false });
    expect(onRes.clip && offRes.clip).toBeTruthy();
    if (!onRes.clip || !offRes.clip) return;

    const sylOn = onRes.clip.syllable_order.map((id) => onRes.clip!.syllables[id]);
    const sylOff = offRes.clip.syllable_order.map((id) => offRes.clip!.syllables[id]);
    const beatSmp = (idx: number) => notes.find((n) => n.rowIdx === idx)!.startSmp;
    expect(sylOn[0].start_smp).toBe(beatSmp(0)); // 杨 (voiced glide)
    expect(sylOn[0].anchor.policy).toBe('speech_timing');
    expect(sylOn[1].start_smp).toBeLessThan(beatSmp(1)); // 家 (voiceless tɕ before beat, medial j on beat)
    expect(sylOn[1].anchor.policy).toBe('nucleus_on_beat');
    expect(sylOn[1].segments[0].end_smp).toBe(beatSmp(1));
    expect(sylOn[1].segments[1].start_smp).toBe(beatSmp(1));
    expect(sylOn[2].start_smp).toBe(beatSmp(2)); // 有 (voiced glide)
    expect(sylOn[3].start_smp).toBe(beatSmp(3)); // 女 (voiced nasal)
    expect(sylOn[4].start_smp).toBeLessThan(beatSmp(4)); // 初 (voiceless affricate)
    expect(sylOn[5].start_smp).toBeLessThan(beatSmp(5)); // 长 (voiceless affricate)
    expect(sylOn[6].start_smp).toBeLessThan(beatSmp(6)); // 成 (voiceless affricate)
    expect(sylOff.every((s, idx) => s.start_smp === beatSmp(idx) && s.anchor.policy === 'speech_timing')).toBe(true);
  });

  it('persists, reads, deletes, and clears guide demo cache safely without IndexedDB', async () => {
    await clearAllGuideDemoCache();
    expect(await loadDemoCache('demo-test-1')).toBeNull();

    const wavBuf = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]).buffer;
    await saveDemoCache({
      demoId: 'demo-test-1',
      createdAt: 1732500000000,
      engineLabel: 'Vitest Fallback',
      computeMs: 12,
      payload: { kind: 'dialect-sandhi', ok: true },
      audios: { sample: wavBuf },
    });

    const loaded = await loadDemoCache<{ kind: string; ok: boolean }>('demo-test-1');
    expect(loaded).not.toBeNull();
    expect(loaded!.payload.kind).toBe('dialect-sandhi');
    expect(loaded!.audios?.sample.byteLength).toBe(8);

    const stats = await getGuideDemoCacheStats();
    expect(stats.count).toBe(1);
    expect(stats.cachedIds).toContain('demo-test-1');

    await deleteDemoCache('demo-test-1');
    expect(await loadDemoCache('demo-test-1')).toBeNull();
  });

  it('matches local model totals, corpus categories, and ONNX slot contracts', () => {
    expect(LOCAL_MODEL_SPECS).toHaveLength(LOCAL_MODEL_TOTALS.count);
    expect(LOCAL_MODEL_TOTALS.count).toBe(9);
    const paramSum = LOCAL_MODEL_SPECS.reduce((acc, m) => acc + m.paramsM, 0);
    expect(paramSum.toFixed(2)).toBe('80.28');
    expect(LOCAL_MODEL_TOTALS.totalParamsText).toBe('80.28 M');

    const validCategories = new Set([
      '本地物理合成',
      '开源朗读语料',
      '受限授权语料',
      '研究情感/表现语料',
      '研究歌唱/特殊发声',
      '独立盲测/自录评测',
      '派生任务缓存',
    ]);
    for (const row of FULL_CORPUS_INVENTORY) {
      expect(validCategories.has(row.category)).toBe(true);
    }

    const alignContract = ONNX_SLOT_CONTRACTS.find((c) => c.name === 'Vox2Align-Lite v2');
    expect(alignContract?.outputs).toContain('phone_frame_logits');
    expect(alignContract?.outputs).toContain('phone_ctc_logits');
    expect(alignContract?.outputs).toContain('boundary_logits');
    expect(alignContract?.outputs).toContain('speech_mask_logit');

    const mountBinary = ENGINE_LOADING_ENDPOINTS.find((e) => e.path === '/api/models/local/mount-binary');
    expect(mountBinary?.payload).toContain('64 MiB');

    expect(SELF_TRAINED_MODEL_SPECS).toHaveLength(7);
    expect(SELF_TRAINED_MODEL_TOTALS.count).toBe(7);
    expect(SELF_TRAINED_MODEL_TOTALS.totalParamsText).toBe('77.67 M');
    expect(SELF_TRAINED_MODEL_TOTALS.totalSizeText).toBe('149.20 MiB');
    expect(FULL_MODEL_ZOO).toHaveLength(7);
    expect(MODEL_ARCHITECTURE_LAYERS).toHaveLength(7);
    expect(SELF_TRAINED_ONNX_CONTRACTS).toHaveLength(7);
    for (const name of [...SELF_TRAINED_MODEL_SPECS.map((m) => m.name), ...SELF_TRAINED_ONNX_CONTRACTS.map((c) => c.name)]) {
      expect(['DPDFNet', 'SwiftF0']).not.toContain(name);
    }
    const reportMd = buildTrainingReportMarkdown();
    expect(reportMd).toContain('V5-Hybrid-TD-FIR');
    expect(reportMd).toContain('## 4. 自研 7 模型训练配方');
    expect(reportMd).toContain('## 7. 自研 7 项 ONNX 槽位');
    expect(reportMd).toContain('Phase 2 Clean');
    expect(reportMd).not.toMatch(/\| DPDFNet \||\| SwiftF0 \||R2-Trill Teacher|M27StyleHiFiGAN24k/);
    expect(reportMd).not.toMatch(/窄标|压紧发声|Stage\s*[45]|KF2Tract|卵圆波|境界线|铃铛|推理解|心室带|藏语\s*\(Bo\)|模态误报|飞轮|守卫|门禁|门控|外科重启|反回音壁|零紧音|真声去钩|域捷径|浊声黑洞|肉点|释爆|鼻漏|紧缩区|轻度耳语|轻嘎裂|重嘎裂|舌后腭化|非嘶音|翘舌|无声化元音|同位音|构音部位|构音方式|协同构音|亚谐波|穿模|实装|完胜/);

    expect(FRONTEND_AND_ROBUSTNESS_SPECS).toHaveLength(3);
    expect(MODEL_TRAINING_RECIPES_DETAIL).toHaveLength(7);
    expect(RUNTIME_DSP_GUARD_SPECS).toHaveLength(5);
    expect(EXCLUDED_CORPUS_HYGIENE_RULES).toHaveLength(5);
    expect(TRACT2AREA_ZONE_METRICS).toHaveLength(6);
    expect(REPORT_LIMITATIONS.length).toBeGreaterThanOrEqual(4);

    for (const row of FULL_CORPUS_INVENTORY) {
      expect(row.name).not.toMatch(/m36_g2019|shards_m33_|m27_g2025_|vocoder_phonation_pack|real_1000h_shards|shards_stage3_flywheel|vox2align_m33_shards|webedit|ong_iong/);
      const isPublicOrResearchCorpus =
        row.category === '开源朗读语料' ||
        row.category === '研究情感/表现语料' ||
        (row.category === '受限授权语料' && !row.name.includes('Ainu Folklore')) ||
        (row.category === '研究歌唱/特殊发声' && !row.name.startsWith('作者'));
      if (isPublicOrResearchCorpus) {
        expect(row.sources?.length ?? 0).toBeGreaterThanOrEqual(1);
      }
      for (const s of row.sources ?? []) {
        expect(s.url).not.toMatch(/66f041e16a60928b05a7e228a89c3799|Interspeech\.2023-1904|persian-nlp\/Persian-Speech-Corpus|wenet\.org\.cn\/opencpop/);
      }
    }
  });

  it('computes real production-pipeline manual charts and dialect sandhi cases without synthetic shortcuts', () => {
    expect(DEMO_CACHE_SCHEMA_VERSION).toBe('v10');

    const phys = computeMainSynthesisPhysicsData();
    expect(phys.msSteps.length).toBeGreaterThanOrEqual(45);
    expect(phys.closureEndMs).toBeGreaterThanOrEqual(10);
    expect(phys.releaseEndMs).toBeGreaterThan(phys.closureEndMs);
    expect(phys.votEndMs).toBeGreaterThan(phys.releaseEndMs);
    const midClosureIdx = phys.msSteps.findIndex((ms) => ms >= phys.closureEndMs * 0.5);
    expect(phys.prPa[midClosureIdx]).toBeGreaterThan(500);
    expect(phys.f0Hz[midClosureIdx]).toBeNull();
    const midVowelIdx = phys.msSteps.findIndex((ms) => ms >= phys.votEndMs + 120);
    expect(phys.f0Hz[midVowelIdx]).not.toBeNull();
    expect(phys.f0Hz[midVowelIdx]!).toBeGreaterThanOrEqual(60);
    expect(phys.f0Hz[midVowelIdx]!).toBeLessThanOrEqual(600);
    expect(phys.ldCm[midVowelIdx]).toBeGreaterThan(phys.ldCm[midClosureIdx]);

    const coart = computeCoarticulationBellBaseline();
    expect(coart.msSteps.length).toBeGreaterThan(20);
    expect(coart.bellEditedTcx[coart.targetFrameIdx]).toBeCloseTo(coart.origTcx[coart.targetFrameIdx] + coart.deltaCm, 2);
    expect(coart.bellEditedTcx[0]).toBeCloseTo(coart.origTcx[0], 3);
    expect(coart.bellEditedTcx[coart.bellEditedTcx.length - 1]).toBeCloseTo(coart.origTcx[coart.origTcx.length - 1], 3);

    const dialectCases = computeDialectSandhiCases();
    expect(dialectCases).toHaveLength(4);
    expect(dialectCases[0].sandhiTones).toEqual(['35', '214']);
    expect(dialectCases[1].sandhiTones).toEqual(['35', '51', '35', '51']);
    expect(dialectCases[2].sandhiTones).toEqual(['44', '33', '21']);
    expect(dialectCases[3].checkedFlags).toEqual([true, false, true, false]);
    expect(dialectCases[3].durScales).toEqual([0.5, 1, 0.5, 1]);

    const wavHeader = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]).buffer;
    const mp3Id3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
    const mp3Sync = new Uint8Array([0xff, 0xfb, 0x90, 0x64]).buffer;
    expect(detectAudioMimeType(wavHeader)).toBe('audio/wav');
    expect(detectAudioMimeType(mp3Id3)).toBe('audio/mpeg');
    expect(detectAudioMimeType(mp3Sync)).toBe('audio/mpeg');
  });

  it('keeps user manuals free of legacy model names, UI emojis, and internal engineering jargon', () => {
    const ipaVoqsText = JSON.stringify(GUIDE_SHARED_APPENDICES.find((s) => s.id === 'guideIpaVoqs'));
    expect(ipaVoqsText).toContain('(.)');
    expect(ipaVoqsText).toContain('80 ms');
    expect(ipaVoqsText).toContain('‖');
    expect(ipaVoqsText).toContain('1.3 sec');
    expect(ipaVoqsText).not.toContain('110 ms');

    const allGuideSerialized = JSON.stringify({
      GUIDE_OVERVIEW_GOALS,
      GUIDE_SHARED_APPENDICES,
      ALL_GUIDE_MODULES,
      VOQS_14_LIST,
      SHORTCUT_GROUPS,
    });
    for (const mod of ALL_GUIDE_MODULES) {
      expect(mod.title.length).toBeLessThanOrEqual(16);
    }
    expect(allGuideSerialized).not.toContain('真的好舒服');
    expect(allGuideSerialized).not.toMatch(/\b(Stage\s*4|Stage\s*5|KF2Tract)\b/i);
    expect(allGuideSerialized).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(allGuideSerialized).not.toMatch(
      /104k\s*步|Student\s*XL|V5-Hybrid-TD-FIR|M27RealtimeGain|Blackman|One-Euro|buildContinuum2D|bellSuperimposedRow|CardLayoutNode|MAX_JOB_FRAMES|\/api\/explore\/card-job|Newton-Raphson|VisualLayer\.keys/,
    );
    const publicOnlySerialized = JSON.stringify({
      GUIDE_SHARED_APPENDICES,
      VOQS_14_LIST,
      SHORTCUT_GROUPS,
      modules: ALL_GUIDE_MODULES.filter((mod) => mod.id !== 'explore'),
    });
    expect(publicOnlySerialized).not.toMatch(/知乎|刘看山|kanshan|zhida[-_]|\bzhihu\b/i);
  });

  it('uses Tract2Vox-Lite neural prewarms and bumped demo cache schema v10', () => {
    expect(DEMO_CACHE_SCHEMA_VERSION).toBe('v10');

    const rootDir = resolve(__dirname, '../..');
    const prewarmSamples = ALL_GUIDE_MODULES.flatMap((mod) =>
      (mod.audioSamples ?? []).flatMap((group) => group.clips),
    );
    const neuralPrewarms = [
      'cantonese_checked.json',
      'creaky_vs_breathy.json',
      'voqs_quality.json',
    ] as const;

    for (const fileName of neuralPrewarms) {
      const payload = JSON.parse(
        readFileSync(resolve(rootDir, 'public/prewarm', fileName), 'utf8'),
      ) as {
        source_badge?: string;
        duration_s?: number;
        geometry_frames?: Array<{ contours?: unknown; resonances_hz?: unknown }>;
      };

      expect(payload.source_badge).toContain('Tract2Vox-Lite');
      expect(payload.source_badge).not.toContain('VTL 2.4');
      expect(Array.isArray(payload.geometry_frames)).toBe(true);
      expect(payload.geometry_frames?.length ?? 0).toBeGreaterThan(0);
      expect(payload.geometry_frames?.[0]?.contours).toBeDefined();
      expect(payload.geometry_frames?.[0]?.resonances_hz).toBeDefined();

      const maxEndSec = prewarmSamples
        .filter((clip) => clip.src.endsWith(`/${fileName.replace(/\.json$/u, '.mp3')}`))
        .reduce((max, clip) => Math.max(max, clip.endSec ?? 0), 0);
      expect(payload.duration_s ?? 0).toBeGreaterThanOrEqual(maxEndSec);
    }

    for (const humanFile of ['suan_mandarin.json', 'swan_english.json'] as const) {
      const payload = JSON.parse(
        readFileSync(resolve(rootDir, 'public/prewarm', humanFile), 'utf8'),
      ) as { source_badge?: string };
      expect(payload.source_badge).toContain('Vox2Tract-Lite');
    }
  });

  it('builds tone and prosody symbol groups from ipa-plus-catalog.json', () => {
    const rootDir = resolve(__dirname, '../..');
    const catalog = JSON.parse(
      readFileSync(resolve(rootDir, 'public/data/ipa-plus-catalog.json'), 'utf8'),
    ) as QuickIpaCatalog;
    const groups = buildQuickIpaGroups(catalog);

    const toneItems = groups.filter((g) => g.category === 'tone').flatMap((g) => g.items);
    const toneSymbols = new Set(toneItems.map((it) => it.symbol));
    const toneDisplays = new Set(toneItems.map((it) => it.display ?? it.symbol));
    expect(toneSymbols).toContain('˥');
    expect(toneSymbols).toContain('⁵');
    expect(toneSymbols).toContain('ꜜ');
    expect(toneDisplays).toContain('◌́');

    const prosodyItems = groups.filter((g) => g.category === 'prosody').flatMap((g) => g.items);
    const prosodySymbols = new Set(prosodyItems.map((it) => it.symbol));
    expect(prosodySymbols).toContain('ˈ');
    expect(prosodySymbols).toContain('ː');
    expect(prosodySymbols).toContain('‿');
    expect(prosodySymbols).toContain('(.)');
    expect(prosodySymbols).toContain('(0.5s)');
  });

  it('compiles main VoQS demo phrases with natural durations and VoQS phonation anchors', () => {
    const emptyLex = new Map<string, string[]>();
    const opts = {
      activeZhStd: 'Standard Chinese (Beijing)' as const,
      personalByLang: {
        zh: emptyLex,
        en: emptyLex,
        ja: emptyLex,
        ko: emptyLex,
        yue: emptyLex,
        ltc: emptyLex,
        ipa: emptyLex,
      },
      cmuLexicon: emptyLex,
      speaker: 'JD2',
      rateScale: 1,
      fRef: 165,
      poseSetId: 'model',
      clipId: 'voqs_test_clip',
    };

    const cases = [
      { notation: '[ma˥˥]', expectedRegime: null },
      { notation: '{3V̤ [ma˧˥] 3V̤}', expectedRegime: 'breathy' as const },
      { notation: '{3V͈ [ma˥˩] 3V͈}', expectedRegime: 'pressed' as const },
      { notation: '{3W [ma˥˥] 3W}', expectedRegime: 'whisper' as const },
    ];

    for (const c of cases) {
      const compiled = compileRuleSentenceSync(c.notation, opts);
      expect(compiled).not.toBeNull();
      expect(compiled!.syllableOrder).toHaveLength(1);
      expect(compiled!.totalSmp).toBeGreaterThan(0);
      expect(compiled!.totalSmp).toBeLessThanOrEqual(msToSamples(600));
      const syl = compiled!.syllables[compiled!.syllableOrder[0]];
      expect(syl.segments.map((s) => s.ipa)).toEqual(['m', 'a']);
      if (c.expectedRegime) {
        expect(compiled!.voqsAnchors.some((a) => a.regime === c.expectedRegime)).toBe(true);
      } else {
        expect(compiled!.voqsAnchors).toHaveLength(0);
      }
    }
  });
});

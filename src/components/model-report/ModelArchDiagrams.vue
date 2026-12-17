<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { useI18n } from '@/i18n';

const { t, locale, ensureNamespace } = useI18n();

onMounted(() => {
  void ensureNamespace('prose', locale.value);
});

watch(locale, (loc) => {
  void ensureNamespace('prose', loc);
});

type NodeKind = 'io' | 'cnn' | 'attn' | 'rnn' | 'phys' | 'out';

interface ArchNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: string[];
  kind: NodeKind;
  tag?: string;
}

interface ArchEdge {
  d: string;
  label?: string;
  lx?: number;
  ly?: number;
  dashed?: boolean;
  accent?: boolean;
}

interface ArchDiagramSpec {
  id: string;
  shortTitle: string;
  title: string;
  badge: string;
  summary: string;
  designNote: string;
  width: number;
  height: number;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

const LEGEND_ITEMS = computed<ReadonlyArray<{ kind: NodeKind; label: string }>>(() => [
  { kind: 'io', label: t('arch.legend.io') },
  { kind: 'cnn', label: t('arch.legend.cnn') },
  { kind: 'attn', label: t('arch.legend.attn') },
  { kind: 'rnn', label: t('arch.legend.rnn') },
  { kind: 'phys', label: t('arch.legend.phys') },
  { kind: 'out', label: t('arch.legend.out') },
]);

const DIAGRAMS = computed<readonly ArchDiagramSpec[]>(() => [
  {
    id: 'vox2tract-lite',
    shortTitle: 'Vox2Tract-Lite',
    title: t('arch.v2t.title'),
    badge: t('arch.v2t.badge'),
    summary: t('arch.v2t.summary'),
    designNote: t('arch.v2t.note'),
    width: 980,
    height: 590,
    nodes: [
      {
        id: 'in_ac',
        x: 40,
        y: 22,
        w: 430,
        h: 74,
        kind: 'io',
        tag: '50 Hz',
        title: 'acoustic_165 (B, T, 165)',
        lines: [t('arch.v2t.in_ac.l1'), t('arch.v2t.in_ac.l2')],
      },
      {
        id: 'in_p4',
        x: 510,
        y: 22,
        w: 430,
        h: 74,
        kind: 'io',
        tag: 'WideF0',
        title: 'pitch_4 (B, T, 4)',
        lines: ['[log_f0_wide, voiced, ac_1T, ac_2T]', t('arch.v2t.in_p4.l2')],
      },
      {
        id: 'stem',
        x: 170,
        y: 126,
        w: 640,
        h: 60,
        kind: 'cnn',
        tag: '169D → 224D',
        title: t('arch.v2t.stem.title'),
        lines: [t('arch.v2t.stem.l1')],
      },
      {
        id: 'conf8',
        x: 130,
        y: 216,
        w: 720,
        h: 72,
        kind: 'attn',
        tag: t('arch.v2t.conf8.tag'),
        title: '8× ConformerBlock (dim=224, heads=4, conv_k=31, MaskedGN=8)',
        lines: [t('arch.v2t.conf8.l1'), t('arch.v2t.conf8.l2')],
      },
      {
        id: 'convnext',
        x: 170,
        y: 318,
        w: 640,
        h: 64,
        kind: 'cnn',
        tag: t('arch.v2t.convnext.tag'),
        title: '2× ConvNeXtBlock1D (dim=224, k=15, expansion=3) + out_norm',
        lines: [t('arch.v2t.convnext.l1')],
      },
      {
        id: 'head_ctrl',
        x: 70,
        y: 416,
        w: 390,
        h: 78,
        kind: 'out',
        tag: t('arch.v2t.head_ctrl.tag'),
        title: 'control_head · Linear(224→33)',
        lines: ['m33_norm (B, T, 33) [-1, 1]', t('arch.v2t.head_ctrl.l2')],
      },
      {
        id: 'head_area',
        x: 520,
        y: 416,
        w: 390,
        h: 78,
        kind: 'out',
        tag: t('arch.v2t.head_area.tag'),
        title: 'area_head · Linear(224→65)',
        lines: ['areas65_log1p (B, T, 65)', t('arch.v2t.head_area.l2')],
      },
      {
        id: 'distill_note',
        x: 70,
        y: 518,
        w: 840,
        h: 50,
        kind: 'phys',
        tag: t('arch.v2t.distill.tag'),
        title: t('arch.v2t.distill.title'),
        lines: [t('arch.v2t.distill.l1')],
      },
    ],
    edges: [
      { d: 'M 255 96 L 255 112 L 420 112 L 420 126' },
      { d: 'M 725 96 L 725 112 L 560 112 L 560 126' },
      { d: 'M 490 186 L 490 216', accent: true },
      { d: 'M 490 288 L 490 318', accent: true },
      { d: 'M 380 382 L 380 399 L 265 399 L 265 416', accent: true },
      { d: 'M 600 382 L 600 399 L 715 399 L 715 416' },
    ],
  },
  {
    id: 'vox2align-v2',
    shortTitle: 'Vox2Align-Lite v2',
    title: t('arch.v2a.title'),
    badge: t('arch.v2a.badge'),
    summary: t('arch.v2a.summary'),
    designNote: t('arch.v2a.note'),
    width: 980,
    height: 600,
    nodes: [
      {
        id: 'in_ac',
        x: 40,
        y: 22,
        w: 280,
        h: 72,
        kind: 'io',
        tag: '50 Hz',
        title: 'acoustic_165 (B, T, 165)',
        lines: [t('arch.v2a.in_ac.l1'), t('arch.v2a.in_ac.l2')],
      },
      {
        id: 'in_p4',
        x: 345,
        y: 22,
        w: 270,
        h: 72,
        kind: 'io',
        tag: 'WideF0',
        title: 'pitch_4 (B, T, 4)',
        lines: [t('arch.v2a.in_p4.l1'), t('arch.v2a.in_p4.l2')],
      },
      {
        id: 'in_lang',
        x: 640,
        y: 22,
        w: 300,
        h: 72,
        kind: 'io',
        tag: t('arch.v2a.in_lang.tag'),
        title: 'lang_id → Emb(10, 256)',
        lines: ['0=AUTO/IPA, zh/en/ja/ko/fa/ar/world/sing', t('arch.v2a.in_lang.l2')],
      },
      {
        id: 'stem',
        x: 120,
        y: 122,
        w: 495,
        h: 58,
        kind: 'cnn',
        title: 'Stem · 2× Conv1d (169→256, k=5, k=3) + LN',
        lines: [t('arch.v2a.stem.l1')],
      },
      {
        id: 'conf10',
        x: 120,
        y: 208,
        w: 740,
        h: 68,
        kind: 'attn',
        tag: t('arch.v2a.conf10.tag'),
        title: '10× ConformerBlock (dim=256, heads=4, conv_k=31, GN=8)',
        lines: [t('arch.v2a.conf10.l1')],
      },
      {
        id: 'convnext',
        x: 170,
        y: 304,
        w: 640,
        h: 58,
        kind: 'cnn',
        tag: t('arch.v2a.convnext.tag'),
        title: '2× ConvNeXtBlock1D (dim=256, k=15, exp=3) + out_norm',
        lines: [t('arch.v2a.convnext.l1')],
      },
      {
        id: 'h_pf',
        x: 40,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: t('arch.v2a.h_pf.tag'),
        title: 'phone_frame_logits (252)',
        lines: [t('arch.v2a.h_pf.l1'), t('arch.v2a.h_pf.l2')],
      },
      {
        id: 'h_ctc',
        x: 347,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: t('arch.v2a.h_ctc.tag'),
        title: 'phone_ctc_logits (252)',
        lines: [t('arch.v2a.h_ctc.l1'), t('arch.v2a.h_ctc.l2')],
      },
      {
        id: 'h_f32',
        x: 654,
        y: 402,
        w: 286,
        h: 74,
        kind: 'out',
        tag: t('arch.v2a.h_f32.tag'),
        title: 'feat32_logits (32)',
        lines: [t('arch.v2a.h_f32.l1'), t('arch.v2a.h_f32.l2')],
      },
      {
        id: 'h_bnd',
        x: 40,
        y: 500,
        w: 286,
        h: 74,
        kind: 'phys',
        tag: t('arch.v2a.h_bnd.tag'),
        title: 'bnd_logits (2)',
        lines: [t('arch.v2a.h_bnd.l1'), t('arch.v2a.h_bnd.l2')],
      },
      {
        id: 'h_sp',
        x: 347,
        y: 500,
        w: 286,
        h: 74,
        kind: 'phys',
        tag: t('arch.v2a.h_sp.tag'),
        title: 'speech_logit (1)',
        lines: [t('arch.v2a.h_sp.l1'), t('arch.v2a.h_sp.l2')],
      },
      {
        id: 'h_lg',
        x: 654,
        y: 500,
        w: 286,
        h: 74,
        kind: 'out',
        tag: t('arch.v2a.h_lg.tag'),
        title: 'lang_logits (10)',
        lines: [t('arch.v2a.h_lg.l1'), t('arch.v2a.h_lg.l2')],
      },
    ],
    edges: [
      { d: 'M 180 94 L 180 108 L 320 108 L 320 122' },
      { d: 'M 480 94 L 480 122' },
      { d: 'M 790 94 L 790 151 L 615 151', accent: true, label: '+lang_emb', lx: 672, ly: 143 },
      { d: 'M 490 180 L 490 208', accent: true },
      { d: 'M 490 276 L 490 304', accent: true },
      { d: 'M 490 362 L 490 384' },
      { d: 'M 183 384 L 797 384' },
      { d: 'M 183 384 L 183 402', accent: true },
      { d: 'M 490 384 L 490 402', accent: true },
      { d: 'M 797 384 L 797 402', accent: true },
      { d: 'M 333 384 L 333 488 L 183 488 L 183 500' },
      { d: 'M 490 476 L 490 500', dashed: true },
      { d: 'M 642 384 L 642 488 L 797 488 L 797 500' },
    ],
  },
  {
    id: 'tract2vox-v5',
    shortTitle: 'Tract2Vox-Lite V5',
    title: t('arch.t2v.title'),
    badge: t('arch.t2v.badge'),
    summary: t('arch.t2v.summary'),
    designNote: t('arch.t2v.note'),
    width: 980,
    height: 758,
    nodes: [
      {
        id: 'in_m33',
        x: 36,
        y: 18,
        w: 440,
        h: 72,
        kind: 'io',
        tag: '50 Hz',
        title: 'm33_norm(33) + f0_hz + voiced',
        lines: [t('arch.t2v.in_m33.l1'), t('arch.t2v.in_m33.l2')],
      },
      {
        id: 'in_spk',
        x: 520,
        y: 18,
        w: 424,
        h: 72,
        kind: 'io',
        tag: t('arch.t2v.in_spk.tag'),
        title: t('arch.t2v.in_spk.title'),
        lines: [t('arch.t2v.in_spk.l1')],
      },
      {
        id: 'gl_nsf',
        x: 36,
        y: 112,
        w: 356,
        h: 156,
        kind: 'phys',
        tag: t('arch.t2v.gl_nsf.tag'),
        title: 'GlottisNSF24kV5 (24 kHz)',
        lines: [
          t('arch.t2v.gl_nsf.l1'),
          t('arch.t2v.gl_nsf.l2'),
          t('arch.t2v.gl_nsf.l3'),
          t('arch.t2v.gl_nsf.l4'),
          t('arch.t2v.gl_nsf.l5'),
        ],
      },
      {
        id: 'ctrl_enc',
        x: 422,
        y: 112,
        w: 224,
        h: 68,
        kind: 'cnn',
        title: 'ctrl_in (35→320)',
        lines: ['Linear + LayerNorm + SiLU', t('arch.t2v.ctrl_enc.l2')],
      },
      {
        id: 'exc_dn',
        x: 422,
        y: 200,
        w: 224,
        h: 68,
        kind: 'cnn',
        title: 'exc_down (513→320)',
        lines: ['Conv1d(k=4, stride=2) + SiLU', t('arch.t2v.exc_dn.l2')],
      },
      {
        id: 'gl_film',
        x: 676,
        y: 112,
        w: 268,
        h: 156,
        kind: 'phys',
        tag: '50/100 Hz',
        title: 'GlottisFiLM (16D)',
        lines: [
          t('arch.t2v.gl_film.l1'),
          t('arch.t2v.gl_film.l2'),
          t('arch.t2v.gl_film.l3'),
          t('arch.t2v.gl_film.l4'),
          t('arch.t2v.gl_film.l5'),
        ],
      },
      {
        id: 'pre_c',
        x: 240,
        y: 298,
        w: 390,
        h: 54,
        kind: 'cnn',
        title: 'pre_conv (640→320, k=5) + LN',
        lines: [t('arch.t2v.pre_c.l1')],
      },
      {
        id: 'conf6',
        x: 180,
        y: 380,
        w: 520,
        h: 68,
        kind: 'attn',
        tag: '6L + 7 FiLM',
        title: '6× Conformer (d=320, h=8, k=15, GN=8)',
        lines: [t('arch.t2v.conf6.l1')],
      },
      {
        id: 'up2x',
        x: 210,
        y: 476,
        w: 460,
        h: 60,
        kind: 'cnn',
        tag: '100 Hz',
        title: 'up_2x · Deconv(×2) + Conv1d(k=5)',
        lines: [t('arch.t2v.up2x.l1')],
      },
      {
        id: 'h_mag',
        x: 36,
        y: 566,
        w: 282,
        h: 74,
        kind: 'out',
        tag: t('arch.t2v.h_mag.tag'),
        title: 'mag_head (320→513)',
        lines: ['+ gate·exc_log_mag + edge_bin_bias(-20)', t('arch.t2v.h_mag.l2')],
      },
      {
        id: 'h_phs',
        x: 349,
        y: 566,
        w: 282,
        h: 74,
        kind: 'out',
        tag: t('arch.t2v.h_phs.tag'),
        title: 'delta/free_phase → iSTFT',
        lines: [t('arch.t2v.h_phs.l1'), t('arch.t2v.h_phs.l2')],
      },
      {
        id: 'h_noi',
        x: 662,
        y: 566,
        w: 282,
        h: 74,
        kind: 'phys',
        tag: 'Path B FIR',
        title: 'noise_mag → TD-FIR',
        lines: [t('arch.t2v.h_noi.l1'), t('arch.t2v.h_noi.l2')],
      },
      {
        id: 'istft',
        x: 190,
        y: 672,
        w: 600,
        h: 58,
        kind: 'phys',
        tag: t('arch.t2v.istft.tag'),
        title: t('arch.t2v.istft.title'),
        lines: [t('arch.t2v.istft.l1')],
      },
    ],
    edges: [
      { d: 'M 214 90 L 214 112', accent: true },
      { d: 'M 360 90 L 360 101 L 534 101 L 534 112' },
      { d: 'M 420 90 L 420 96 L 810 96 L 810 112', dashed: true },
      { d: 'M 392 234 L 422 234', accent: true, label: 'exc_log_mag', lx: 344, ly: 288 },
      { d: 'M 534 180 L 534 200', dashed: true },
      { d: 'M 534 268 L 534 284 L 435 284 L 435 298' },
      { d: 'M 435 352 L 435 380', accent: true },
      { d: 'M 732 90 L 732 101 L 656 101 L 656 414 L 700 414', dashed: true, label: '7×SpeakerFiLM', lx: 658, ly: 368 },
      { d: 'M 810 268 L 810 414 L 700 414', accent: true },
      { d: 'M 810 414 L 810 506 L 670 506', accent: true, label: 'GlottisFiLM 100 Hz', lx: 696, ly: 498 },
      { d: 'M 440 448 L 440 476', accent: true },
      { d: 'M 440 536 L 440 552' },
      { d: 'M 177 552 L 803 552' },
      { d: 'M 177 552 L 177 566' },
      { d: 'M 490 552 L 490 566' },
      { d: 'M 803 552 L 803 566' },
      { d: 'M 177 640 L 177 658 L 380 658 L 380 672' },
      { d: 'M 490 640 L 490 672', accent: true },
      { d: 'M 803 640 L 803 658 L 600 658 L 600 672', accent: true },
    ],
  },
  {
    id: 'vox2spk-v3',
    shortTitle: 'Vox2Spk-Lite v3.1',
    title: t('arch.v2s.title'),
    badge: t('arch.v2s.badge'),
    summary: t('arch.v2s.summary'),
    designNote: t('arch.v2s.note'),
    width: 980,
    height: 495,
    nodes: [
      {
        id: 'mel_in',
        x: 34,
        y: 44,
        w: 256,
        h: 74,
        kind: 'io',
        tag: t('arch.v2s.mel_in.tag'),
        title: 'log_mel (B, 80, T)',
        lines: ['50 Hz Slaney Mel (40–7600 Hz)', t('arch.v2s.mel_in.l2')],
      },
      {
        id: 'stem',
        x: 34,
        y: 152,
        w: 256,
        h: 64,
        kind: 'cnn',
        title: 'in_conv (80→512, k=5)',
        lines: ['+ BatchNorm1d + SiLU', t('arch.v2s.stem.l2')],
      },
      {
        id: 'r1',
        x: 318,
        y: 30,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=2',
        title: 'SE-Res2Block #1 (C=512)',
        lines: [t('arch.v2s.r1.l1')],
      },
      {
        id: 'r2',
        x: 318,
        y: 126,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=3',
        title: 'SE-Res2Block #2 (C=512)',
        lines: [t('arch.v2s.r2.l1')],
      },
      {
        id: 'r3',
        x: 318,
        y: 222,
        w: 282,
        h: 64,
        kind: 'cnn',
        tag: 'd=4',
        title: 'SE-Res2Block #3 (C=512)',
        lines: [t('arch.v2s.r3.l1')],
      },
      {
        id: 'mfa',
        x: 660,
        y: 78,
        w: 286,
        h: 66,
        kind: 'cnn',
        tag: t('arch.v2s.mfa.tag'),
        title: 'MFA (1536→640, k=1)',
        lines: [t('arch.v2s.mfa.l1')],
      },
      {
        id: 'asp',
        x: 660,
        y: 178,
        w: 286,
        h: 72,
        kind: 'attn',
        tag: '1280D',
        title: t('arch.v2s.asp.title'),
        lines: [t('arch.v2s.asp.l1'), t('arch.v2s.asp.l2')],
      },
      {
        id: 'fc',
        x: 660,
        y: 284,
        w: 286,
        h: 74,
        kind: 'out',
        tag: '512D',
        title: 'fc (1280→512) + BN + L2',
        lines: [t('arch.v2s.fc.l1'), t('arch.v2s.fc.l2')],
      },
      {
        id: 'v3_obj',
        x: 34,
        y: 340,
        w: 566,
        h: 120,
        kind: 'phys',
        tag: t('arch.v2s.obj.tag'),
        title: t('arch.v2s.obj.title'),
        lines: [t('arch.v2s.obj.l1'), t('arch.v2s.obj.l2'), t('arch.v2s.obj.l3')],
      },
    ],
    edges: [
      { d: 'M 162 118 L 162 152' },
      { d: 'M 290 184 L 304 184 L 304 62 L 318 62' },
      { d: 'M 459 94 L 459 126' },
      { d: 'M 459 190 L 459 222' },
      { d: 'M 600 62 L 630 62 L 630 96 L 660 96', accent: true },
      { d: 'M 600 158 L 630 158 L 630 111 L 660 111', accent: true },
      { d: 'M 600 254 L 630 254 L 630 126 L 660 126', accent: true },
      { d: 'M 803 144 L 803 178' },
      { d: 'M 803 250 L 803 284' },
      { d: 'M 600 400 L 803 400 L 803 358', dashed: true, label: t('arch.v2s.edge'), lx: 642, ly: 392 },
    ],
  },
  {
    id: 'ipa2tract-v4',
    shortTitle: 'IPA2Tract-Lite',
    title: t('arch.i2t.title'),
    badge: t('arch.i2t.badge'),
    summary: t('arch.i2t.summary'),
    designNote: t('arch.i2t.note'),
    width: 980,
    height: 590,
    nodes: [
      {
        id: 'cond_108',
        x: 34,
        y: 22,
        w: 596,
        h: 82,
        kind: 'io',
        tag: t('arch.i2t.cond.tag'),
        title: 'cond_108 (B, T, 108)',
        lines: [t('arch.i2t.cond.l1'), t('arch.i2t.cond.l2')],
      },
      {
        id: 'qta_base',
        x: 656,
        y: 22,
        w: 290,
        h: 82,
        kind: 'phys',
        tag: t('arch.i2t.qta.tag'),
        title: t('arch.i2t.qta.title'),
        lines: ['engine/m33_qta_baseline.py', t('arch.i2t.qta.l2')],
      },
      {
        id: 'in_proj',
        x: 112,
        y: 134,
        w: 440,
        h: 52,
        kind: 'cnn',
        title: 'in_proj · Linear(108→256) + LayerNorm + GELU',
        lines: [t('arch.i2t.in_proj.l1')],
      },
      {
        id: 'conf6',
        x: 112,
        y: 214,
        w: 440,
        h: 62,
        kind: 'attn',
        tag: t('arch.i2t.conf6.tag'),
        title: '6× Conformer (d=256, h=4, k=15)',
        lines: [t('arch.i2t.conf6.l1')],
      },
      {
        id: 'bigru',
        x: 112,
        y: 304,
        w: 440,
        h: 54,
        kind: 'rnn',
        title: t('arch.i2t.bigru.title'),
        lines: [t('arch.i2t.bigru.l1')],
      },
      {
        id: 'delta_head',
        x: 112,
        y: 386,
        w: 440,
        h: 62,
        kind: 'out',
        tag: t('arch.i2t.delta.tag'),
        title: 'delta_head · 2× Linear(256→256→33)',
        lines: ['eff_delta = delta × (1 - 0.90 × pin_mask_33)', t('arch.i2t.delta.l2')],
      },
      {
        id: 'res_out',
        x: 112,
        y: 482,
        w: 460,
        h: 74,
        kind: 'out',
        tag: t('arch.i2t.res.tag'),
        title: 'm33_norm = clamp(x_base_33 + eff_delta, -1, 1)',
        lines: [t('arch.i2t.res.l1'), t('arch.i2t.res.l2')],
      },
      {
        id: 'area_guard',
        x: 656,
        y: 466,
        w: 290,
        h: 90,
        kind: 'phys',
        tag: t('arch.i2t.area.tag'),
        title: 'Tract2Area-Proxy v2',
        lines: [t('arch.i2t.area.l1'), t('arch.i2t.area.l2'), t('arch.i2t.area.l3')],
      },
    ],
    edges: [
      { d: 'M 332 104 L 332 134', accent: true },
      { d: 'M 332 186 L 332 214', accent: true },
      { d: 'M 332 276 L 332 304', accent: true },
      { d: 'M 332 358 L 332 386', accent: true },
      { d: 'M 332 448 L 332 482', accent: true },
      { d: 'M 801 104 L 801 428 L 614 428 L 614 518 L 572 518', accent: true, label: 'x_base_33', lx: 676, ly: 420 },
      { d: 'M 572 542 L 656 542', dashed: true, label: t('arch.i2t.edge'), lx: 580, ly: 534 },
    ],
  },
  {
    id: 'text2prosody-v3',
    shortTitle: 'Text2Prosody-Lite',
    title: t('arch.t2p.title'),
    badge: t('arch.t2p.badge'),
    summary: t('arch.t2p.summary'),
    designNote: t('arch.t2p.note'),
    width: 980,
    height: 632,
    nodes: [
      {
        id: 'in_114',
        x: 90,
        y: 20,
        w: 800,
        h: 96,
        kind: 'io',
        tag: t('arch.t2p.in114.tag'),
        title: t('arch.t2p.in114.title'),
        lines: [t('arch.t2p.in114.l1'), t('arch.t2p.in114.l2'), t('arch.t2p.in114.l3')],
      },
      {
        id: 'proj',
        x: 230,
        y: 144,
        w: 520,
        h: 52,
        kind: 'cnn',
        title: 'in_proj · Linear(114→192) + LayerNorm + GELU',
        lines: [t('arch.t2p.proj.l1')],
      },
      {
        id: 'conf6',
        x: 230,
        y: 224,
        w: 520,
        h: 58,
        kind: 'attn',
        tag: t('arch.t2p.conf6.tag'),
        title: '6× ConformerBlock (dim=192, heads=4, conv_k=7, GN=8)',
        lines: [t('arch.t2p.conf6.l1')],
      },
      {
        id: 'bigru',
        x: 230,
        y: 310,
        w: 520,
        h: 54,
        kind: 'rnn',
        title: t('arch.t2p.bigru.title'),
        lines: [t('arch.t2p.bigru.l1')],
      },
      {
        id: 'head1',
        x: 285,
        y: 392,
        w: 410,
        h: 54,
        kind: 'out',
        tag: t('arch.t2p.head1.tag'),
        title: 'dur_head · 2× Linear(192→96→1)',
        lines: [t('arch.t2p.head1.l1')],
      },
      {
        id: 'cat_dur',
        x: 310,
        y: 472,
        w: 360,
        h: 50,
        kind: 'phys',
        title: t('arch.t2p.cat.title'),
        lines: [t('arch.t2p.cat.l1')],
      },
      {
        id: 'head2',
        x: 90,
        y: 548,
        w: 360,
        h: 62,
        kind: 'out',
        tag: t('arch.t2p.head2.tag'),
        title: 'pause_head (193→96→2)',
        lines: ['pause_logit + log_pause_dur', t('arch.t2p.head2.l2')],
      },
      {
        id: 'head3',
        x: 530,
        y: 548,
        w: 360,
        h: 62,
        kind: 'out',
        tag: t('arch.t2p.head3.tag'),
        title: 'f0_head (193→192→4)',
        lines: [t('arch.t2p.head3.l1'), 'JA r=0.8526 / ZH r=0.7865 / KO_AP r=0.5643'],
      },
    ],
    edges: [
      { d: 'M 490 116 L 490 144' },
      { d: 'M 490 196 L 490 224', accent: true },
      { d: 'M 490 282 L 490 310', accent: true },
      { d: 'M 490 364 L 490 392' },
      { d: 'M 490 446 L 490 472', accent: true },
      { d: 'M 230 337 L 180 337 L 180 497 L 310 497', dashed: true, label: 'h (192D)', lx: 112, ly: 418 },
      { d: 'M 415 522 L 415 536 L 270 536 L 270 548', accent: true },
      { d: 'M 565 522 L 565 536 L 710 536 L 710 548', accent: true },
    ],
  },
  {
    id: 'tract2area-v2',
    shortTitle: 'Tract2Area-Proxy v2',
    title: t('arch.t2a.title'),
    badge: t('arch.t2a.badge'),
    summary: t('arch.t2a.summary'),
    designNote: t('arch.t2a.note'),
    width: 980,
    height: 465,
    nodes: [
      {
        id: 'in_20',
        x: 240,
        y: 22,
        w: 500,
        h: 64,
        kind: 'io',
        tag: '20D R21',
        title: 'tract20_norm (B, T, 20)',
        lines: ['HX, HY, JX, JA, LP, LD, VS, VO, TCX..TS3 (17D) + TRX, TRY, LH (3D)'],
      },
      {
        id: 'in_proj',
        x: 240,
        y: 114,
        w: 500,
        h: 52,
        kind: 'rnn',
        title: 'in_proj · Linear(20→384) + GELU',
        lines: [t('arch.t2a.in_proj.l1')],
      },
      {
        id: 'res_mlp',
        x: 190,
        y: 194,
        w: 600,
        h: 96,
        kind: 'rnn',
        tag: '5× ResMLP',
        title: t('arch.t2a.res_mlp.title'),
        lines: [t('arch.t2a.res_mlp.l1'), t('arch.t2a.res_mlp.l2')],
      },
      {
        id: 'head_6z',
        x: 90,
        y: 326,
        w: 380,
        h: 112,
        kind: 'phys',
        tag: 'R²=0.998',
        title: 'zone_head (384→6) + Softplus',
        lines: [t('arch.t2a.head_6z.l1'), t('arch.t2a.head_6z.l2'), t('arch.t2a.head_6z.l3')],
      },
      {
        id: 'head_50t',
        x: 510,
        y: 326,
        w: 380,
        h: 112,
        kind: 'out',
        tag: t('arch.t2a.head_50t.tag'),
        title: 'tube_head (384→50) + Softplus',
        lines: [t('arch.t2a.head_50t.l1'), t('arch.t2a.head_50t.l2'), t('arch.t2a.head_50t.l3')],
      },
    ],
    edges: [
      { d: 'M 490 86 L 490 114' },
      { d: 'M 490 166 L 490 194', accent: true },
      { d: 'M 410 290 L 410 308 L 280 308 L 280 326', accent: true },
      { d: 'M 570 290 L 570 308 L 700 308 L 700 326' },
    ],
  },
]);

const activeDiagramId = ref<string>('vox2tract-lite');
const showAllDiagrams = ref<boolean>(false);

const visibleDiagrams = computed<readonly ArchDiagramSpec[]>(() => {
  if (showAllDiagrams.value) return DIAGRAMS.value;
  const found = DIAGRAMS.value.find((d) => d.id === activeDiagramId.value);
  return found ? [found] : [DIAGRAMS.value[0]];
});

function nodeTitleY(node: ArchNode): number {
  if (node.lines.length <= 2) return node.y + 22;
  return node.y + 21;
}

function nodeLineY(node: ArchNode, idx: number): number {
  const startY = node.lines.length >= 4 ? node.y + 42 : node.y + 41;
  const step = node.lines.length >= 4 ? 19 : 17;
  return startY + idx * step;
}
</script>

<template>
  <div class="arch-diagrams-wrap">
    <!-- Top toolbar: 7 M33 model tabs + expand-all toggle -->
    <div class="arch-toolbar">
      <div class="arch-tab-row">
        <button
          v-for="d in DIAGRAMS"
          :key="d.id"
          type="button"
          class="btn xs"
          :class="{ primary: !showAllDiagrams && activeDiagramId === d.id }"
          @click="
            showAllDiagrams = false;
            activeDiagramId = d.id;
          "
        >
          {{ d.shortTitle }}
        </button>
      </div>
      <div class="arch-tool-right">
        <button
          type="button"
          class="btn xs"
          :class="{ active: showAllDiagrams }"
          @click="showAllDiagrams = !showAllDiagrams"
        >
          <IconSvg name="layers" :size="12" />
          <span>{{ showAllDiagrams ? t('arch.ui.singleView') : t('arch.ui.expandAll', { count: DIAGRAMS.length }) }}</span>
        </button>
      </div>
    </div>

    <div class="arch-legend">
      <span v-for="item in LEGEND_ITEMS" :key="item.kind" class="arch-legend-item">
        <i class="arch-dot" :class="`kind-${item.kind}`" />
        <span>{{ item.label }}</span>
      </span>
    </div>

    <div class="arch-list">
      <div v-for="diag in visibleDiagrams" :key="diag.id" class="editorial-card arch-diagram-card selectable">
        <div class="arch-card-head">
          <strong>{{ diag.title }}</strong>
          <span class="tree-tag mono">{{ diag.badge }}</span>
        </div>
        <p class="muted arch-summary">{{ diag.summary }}</p>

        <div class="arch-svg-frame">
          <svg
            :viewBox="`0 0 ${diag.width} ${diag.height}`"
            class="arch-svg"
            role="img"
            :aria-label="diag.title"
          >
            <defs>
              <marker
                :id="`arrow-${diag.id}`"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 8.8 5 L 0 8.8 z" class="arch-marker" />
              </marker>
              <marker
                :id="`arrow-accent-${diag.id}`"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 8.8 5 L 0 8.8 z" class="arch-marker-accent" />
              </marker>
            </defs>

            <!-- Connectors -->
            <g>
              <template v-for="(edge, eIdx) in diag.edges" :key="eIdx">
                <path
                  :d="edge.d"
                  fill="none"
                  class="arch-edge"
                  :class="{ dashed: edge.dashed, accent: edge.accent }"
                  :marker-end="edge.accent ? `url(#arrow-accent-${diag.id})` : `url(#arrow-${diag.id})`"
                />
                <text
                  v-if="edge.label && edge.lx != null && edge.ly != null"
                  :x="edge.lx"
                  :y="edge.ly"
                  class="arch-edge-label"
                >
                  {{ edge.label }}
                </text>
              </template>
            </g>

            <!-- Nodes -->
            <g v-for="node in diag.nodes" :key="node.id" :class="`arch-node kind-${node.kind}`">
              <rect
                :x="node.x"
                :y="node.y"
                :width="node.w"
                :height="node.h"
                rx="8"
                ry="8"
                class="arch-node-bg"
              />
              <rect
                :x="node.x"
                :y="node.y"
                width="4"
                :height="node.h"
                rx="2"
                class="arch-node-bar"
              />
              <text
                :x="node.x + 14"
                :y="nodeTitleY(node)"
                class="arch-node-title"
              >
                {{ node.title }}
              </text>
              <g v-if="node.tag">
                <text
                  :x="node.x + node.w - 10"
                  :y="nodeTitleY(node)"
                  text-anchor="end"
                  class="arch-node-tag"
                >
                  {{ node.tag }}
                </text>
              </g>
              <text
                v-for="(line, lIdx) in node.lines"
                :key="lIdx"
                :x="node.x + 14"
                :y="nodeLineY(node, lIdx)"
                class="arch-node-line"
              >
                {{ line }}
              </text>
            </g>
          </svg>
        </div>

        <div class="arch-design-note">
          <IconSvg name="info" :size="13" />
          <span>{{ diag.designNote }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.arch-diagrams-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.arch-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.arch-tab-row,
.arch-tool-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.arch-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 0.82rem;
  color: var(--muted);
  padding: 6px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 55%, var(--panel));
}

.arch-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.arch-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

.arch-dot.kind-io {
  background: var(--muted);
}
.arch-dot.kind-cnn {
  background: var(--teal);
}
.arch-dot.kind-attn {
  background: var(--accent);
}
.arch-dot.kind-rnn {
  background: var(--violet);
}
.arch-dot.kind-phys {
  background: var(--success);
}
.arch-dot.kind-out {
  background: var(--warning);
}

.arch-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.arch-diagram-card {
  box-shadow: none;
  gap: 10px;
}

.arch-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.96rem;
}

.arch-summary {
  margin: 0;
  font-size: 0.89rem;
  line-height: 1.58;
}

.arch-svg-frame {
  width: 100%;
  overflow-x: auto;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background:
    radial-gradient(circle at 18% 12%, color-mix(in srgb, var(--accent) 5%, transparent), transparent 48%),
    color-mix(in srgb, var(--app) 76%, var(--panel));
  padding: 12px;
  box-sizing: border-box;
}

.arch-svg {
  display: block;
  width: 100%;
  min-width: 720px;
  max-width: 1060px;
  height: auto;
  margin: 0 auto;
  font-family: var(--font-ui, system-ui, sans-serif);
}

.arch-edge {
  stroke: color-mix(in srgb, var(--muted) 72%, var(--panel-border));
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.arch-edge.dashed {
  stroke-dasharray: 5 4;
}

.arch-edge.accent {
  stroke: color-mix(in srgb, var(--accent) 82%, var(--text));
  stroke-width: 2;
}

.arch-marker {
  fill: color-mix(in srgb, var(--muted) 78%, var(--panel-border));
}

.arch-marker-accent {
  fill: color-mix(in srgb, var(--accent) 88%, var(--text));
}

.arch-edge-label {
  font-size: 11px;
  font-weight: 600;
  fill: var(--muted);
  font-family: var(--font-mono, monospace);
}

.arch-node-bg {
  fill: color-mix(in srgb, var(--ctrl-bg) 88%, var(--panel));
  stroke: var(--panel-border);
  stroke-width: 1.25;
}

.arch-node.kind-io .arch-node-bar {
  fill: var(--muted);
}
.arch-node.kind-io .arch-node-bg {
  stroke: color-mix(in srgb, var(--muted) 45%, var(--panel-border));
}

.arch-node.kind-cnn .arch-node-bar {
  fill: var(--teal);
}
.arch-node.kind-cnn .arch-node-bg {
  fill: color-mix(in srgb, var(--teal) 7%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--teal) 42%, var(--panel-border));
}

.arch-node.kind-attn .arch-node-bar {
  fill: var(--accent);
}
.arch-node.kind-attn .arch-node-bg {
  fill: color-mix(in srgb, var(--accent) 10%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--accent) 52%, var(--panel-border));
}

.arch-node.kind-rnn .arch-node-bar {
  fill: var(--violet);
}
.arch-node.kind-rnn .arch-node-bg {
  fill: color-mix(in srgb, var(--violet) 8%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--violet) 44%, var(--panel-border));
}

.arch-node.kind-phys .arch-node-bar {
  fill: var(--success);
}
.arch-node.kind-phys .arch-node-bg {
  fill: color-mix(in srgb, var(--success) 9%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--success) 46%, var(--panel-border));
}

.arch-node.kind-out .arch-node-bar {
  fill: var(--warning);
}
.arch-node.kind-out .arch-node-bg {
  fill: color-mix(in srgb, var(--warning) 8%, var(--ctrl-bg));
  stroke: color-mix(in srgb, var(--warning) 46%, var(--panel-border));
}

.arch-node-title {
  font-size: 12.6px;
  font-weight: 700;
  fill: var(--text);
}

.arch-node-tag {
  font-size: 10.5px;
  font-weight: 700;
  fill: var(--accent);
  font-family: var(--font-mono, monospace);
}

.arch-node-line {
  font-size: 11.2px;
  fill: var(--muted);
  font-family: var(--font-mono, var(--font-ui, monospace));
}

.arch-design-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--accent) 7%, var(--panel));
  border-left: 3px solid var(--accent);
  font-size: 0.86rem;
  line-height: 1.56;
  color: var(--text);
}

.arch-design-note :deep(svg) {
  flex: none;
  margin-top: 2px;
  color: var(--accent);
}
</style>

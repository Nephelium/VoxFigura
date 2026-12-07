<script setup lang="ts">
import { publicAssetUrl } from '@/utils/asset-url';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import ModelConnection from '@/components/ai/ModelConnection.vue';
import { renderMarkdown } from '@/components/ai/markdown-render';
import {
  HOSTED_AI_LIMIT_EXCEEDED,
  hostedAiStatus,
  refreshHostedAiStatus,
} from '@/data/hosted-ai';
import { renderChatMath } from './explore-math';
import { enhanceChatRichHtml } from './zhihu-content';
import type { ZhihuPreferences } from './zhihu-author-preferences';
import { useWorkbenchStore } from '@/stores/workbench';
import { KANSHAN_ASSETS, KANSHAN_QUIPS } from './cases';
import * as session from './session';
import type { KanshanMood } from './session';
import {
  KanshanApiError,
  runKanshanChatTurn,
  type KanshanExploreSnapshot,
  type KanshanUiMessage,
} from './kanshan-ai';

const props = defineProps<{
  getExploreSnapshot: () => KanshanExploreSnapshot;
  getPreferences?: () => ZhihuPreferences;
  recordings?: boolean;
  phonationDemo?: boolean;
}>();

const emit = defineEmits<{
  openConnection: [];
  quickAction: [action: 'demo' | 'compare' | 'auditionAb' | 'reset'];
  auditionIpa: [ipa: string, label: string];
  openZhihuUrl: [url: string];
}>();

const wb = useWorkbenchStore();
const llmConfigured = computed(() =>
  Boolean(wb.aiToolsApiKey.value.trim() && wb.aiToolsBaseUrl.value.trim() && wb.aiToolsModel.value.trim()),
);
const hostedLlmReady = computed(() =>
  hostedAiStatus.value.available && hostedAiStatus.value.remaining > 0,
);
const hostedLlmExhausted = computed(() =>
  hostedAiStatus.value.available && hostedAiStatus.value.remaining <= 0,
);
const llmReady = computed(() => llmConfigured.value || hostedLlmReady.value);

const configOpen = ref(false);
const configMode = ref<'llm' | 'zhida'>('llm');
const preferredBackend = ref<'llm' | 'zhida'>('llm');
const heroCompact = ref(false);
const attachZhidaContext = ref(true);

const hasSecret = computed(() => Boolean(session.accessSecret.value.trim()));
const hostedZhidaReady = computed(() =>
  session.hostedZhihuQuota.value.zhidaAvailable && session.hostedZhihuQuota.value.zhidaRemaining > 0,
);
const hostedZhidaExhausted = computed(() =>
  session.hostedZhihuQuota.value.zhidaAvailable && session.hostedZhihuQuota.value.zhidaRemaining <= 0,
);
const zhidaReady = computed(() => hasSecret.value || hostedZhidaReady.value);

const effectiveBackend = computed<'llm' | 'zhida'>(() => {
  if (preferredBackend.value === 'zhida' && zhidaReady.value) return 'zhida';
  if (preferredBackend.value === 'llm' && llmReady.value) return 'llm';
  if (llmReady.value) return 'llm';
  if (zhidaReady.value) return 'zhida';
  return preferredBackend.value;
});
const isZhidaActive = computed(() => effectiveBackend.value === 'zhida' && zhidaReady.value);
const usingHostedLlm = computed(() => !isZhidaActive.value && !llmConfigured.value && hostedLlmReady.value);
const usingHostedZhida = computed(() => isZhidaActive.value && !hasSecret.value && hostedZhidaReady.value);
const configured = computed(() => llmReady.value || zhidaReady.value);

const statusButtonLabel = computed(() => {
  if (isZhidaActive.value) {
    return usingHostedZhida.value
      ? `知乎直答 · 剩 ${session.hostedZhihuQuota.value.zhidaRemaining}/${session.hostedZhihuQuota.value.zhidaLimit}`
      : '已连知乎直答';
  }
  if (llmConfigured.value) return '已连模型';
  if (usingHostedLlm.value) {
    return `${hostedAiStatus.value.providerName} · 剩 ${hostedAiStatus.value.remaining}/${hostedAiStatus.value.limit}`;
  }
  return '配置 API';
});

const zhidaSecretDraft = ref(session.accessSecret.value);
const zhidaConfigError = ref('');

const askInput = ref('');
const messages = ref<KanshanUiMessage[]>([]);
const chatBusy = ref(false);
const chatStage = ref('');
const toolSteps = ref<string[]>([]);
const feedRef = ref<HTMLDivElement | null>(null);
const imgFallback = ref(false);
const bouncing = ref(false);
let activeAbort: AbortController | null = null;
let msgSeq = 1;

const starterPrompts = [
  '检索知乎上关于当前音的讨论，并结合声道构型讲讲发音要领',
  '对比当前音 A 与音 B 的舌位、唇形和共振峰差异',
  '查查本地项目知识库里 VTL 2.4 与 Tract2Vox-Lite 是怎么协同工作的',
];

const zhidaStarterPrompts = [
  '结合当前探索主题，讲讲语音学和声学上的核心区别',
  '这个发音现象在汉语方言或外语教学中有哪些常见误区？',
  '推荐几篇适合入门阅读的发声生理或声学共振峰延伸思路',
];

const OFFLINE_DEMO_ANSWERS: Record<string, string> = {
  [zhidaStarterPrompts[0]]:
    '以默认的跨语言对照为例：普通话「算」`[swan⁵¹]` 的核元音为偏前低不圆唇元音 `[a]`，下颌与口腔开口度较大、`F1` 较高，整体读全降调 `51`（去声）；英式英语（RP）`swan` `[swɒn]` 则使用后低圆唇元音 `[ɒ]`，伴随舌体后缩与唇突度（`LP`）增大，第二共振峰 `F2` 显著降低，听感更低沉圆润。\n\n左栏正文或下方芯片里的 `[swan⁵¹]`、`[swɒn]` 与 `[a]` 都可以直接左键点击试听，右键点击可设为对比音 B。\n\n> 当前处于离线科普示例模式；访问官网托管版可直接免登录使用 DeepSeek / 知乎直答，或在右上角「配置 API」填入个人密钥。',
  [zhidaStarterPrompts[1]]:
    '汉语母语者常见的两个发音偏误：一是用普通话不圆唇低元音 `[a]`（如 `[swan⁵¹]`）替代英式英语后低圆唇元音 `[ɒ]`（如 `[swɒn]`），导致圆唇度与舌体后缩不足；二是听辨部分粤语方言（如桂南白话或四邑片口音）中的清齿龈边擦音 `[ɬ]`（如「三」`[ɬaːm⁵⁵]`）时，容易用清齿龈擦音 `[s]` 替代，二者区别在于 `[ɬ]` 须由舌尖/舌叶中线抵住齿龈，气流从舌体两侧溢出。\n\n点击 `[ɬ]` 与 `[s]` 可立刻在中央 3D 声道对比两者在横截面积与舌尖接触上的差异。\n\n> 连接默认 DeepSeek 或知乎直答后，刘看山会自动检索知乎上的语音学讨论并补充参考来源。',
  [zhidaStarterPrompts[2]]:
    '入门理解发声生理与共振峰可以从三条主线切入：\n1. **声源—滤波器理论**：声带周期振动的基频 `F0`（对比常态发声 `[a]`、假声 `{F a F}` 与嘎裂声 `{C a C}`）与声道截面积函数的声学传递特性共同决定元音音色。\n2. **共振峰的发音生理对应**：第一共振峰 `F1` 与舌位高低（下颌开度）呈负相关，开口度越大 `F1` 越高；第二共振峰 `F2` 主要受舌位前后与圆唇唇道延长调制。\n3. **鼻音耦合与反共振**：软腭下垂（腭咽开启，`VO` 参数）会接通鼻腔旁路并引入反共振零点，可直接在中间声道调参滑块拖拽体验。\n\n> 配置 API Key 或接入官网免费托管后，可以继续让刘看山联动知乎讨论与实时声道参数答疑。',
  '检索知乎上关于当前音的讨论，并结合声道构型讲讲发音要领':
    '以当前「算 vs swan」为例：普通话 `[swan⁵¹]` 仅在介音 `[w]` 处短暂圆唇，进入核元音 `[a]` 后迅速展唇；英式英语 `[swɒn]` 则持续保持较小的唇距（`LD`）、较大的唇突度（`LP`）与舌体后缩（`TBX/TBY`）。你可以点击中间的「重叠对照」或「双音对照」直观观察声道轮廓。\n\n> 若需实时检索知乎讨论与工具联动，可在右上角「配置 API」接入 DeepSeek、个人 API Key 或知乎直答。',
  '对比当前音 A 与音 B 的舌位、唇形和共振峰差异':
    '音 A `[swan⁵¹]` 核元音舌位偏前低且不圆唇，`F2` 较高；音 B `[swɒn]` 舌体后缩且持续圆唇，`F2` 显著下移。点击中央的「过渡演示」可以听辨两个构型之间的连续统过渡。\n\n> 连接模型后，刘看山会结合你当前选中的任意音标实时计算参数差异并解答。',
  '查查本地项目知识库里 VTL 2.4 与 Tract2Vox-Lite 是怎么协同工作的':
    '在 VoxFigura 中，VocalTractLab 2.4（`JD2` 解剖几何）负责提供精确的 19 维生理构型与截面传递函数解释；神经声学前端与 `Tract2Vox-Lite`（`V5-Hybrid-TD-FIR`）则在同构的 M33 物理控制空间内执行高保真 24 kHz 神经合成与时域混合激励滤波，实现「同一组声道动作既可纯物理发声、也可神经拟真合成」的双模同源。\n\n> 当前为离线示例回复；连接模型后可检索完整技术文档与实时工程上下文。',
};

const MOOD_CYCLE: KanshanMood[] = ['idle', 'greet', 'sway', 'computer', 'dribble', 'sleepy'];
let quipIdx = 0;
let bounceTimer: number | null = null;

const assetInfo = computed(() => KANSHAN_ASSETS[session.exploreKanshanMood.value] ?? KANSHAN_ASSETS.idle);

function renderAssistantHtml(markdown: string): string {
  return enhanceChatRichHtml(renderChatMath(renderMarkdown(markdown)));
}

function onClickAvatar(): void {
  const curIdx = MOOD_CYCLE.indexOf(session.exploreKanshanMood.value);
  const nextMood = MOOD_CYCLE[(curIdx + 1) % MOOD_CYCLE.length];
  session.exploreKanshanMood.value = nextMood;
  session.exploreKanshanText.value = KANSHAN_QUIPS[quipIdx % KANSHAN_QUIPS.length];
  quipIdx += 1;
  bouncing.value = false;
  if (bounceTimer !== null) {
    window.clearTimeout(bounceTimer);
    bounceTimer = null;
  }
  requestAnimationFrame(() => {
    bouncing.value = true;
    bounceTimer = window.setTimeout(() => {
      bouncing.value = false;
      bounceTimer = null;
    }, 520);
  });
}

async function scrollFeedToBottom(): Promise<void> {
  await nextTick();
  if (feedRef.value) {
    feedRef.value.scrollTop = feedRef.value.scrollHeight;
  }
}

function abortChat(): void {
  activeAbort?.abort();
  activeAbort = null;
  chatBusy.value = false;
  chatStage.value = '';
  toolSteps.value = [];
  session.exploreKanshanMood.value = 'idle';
}

function stopChat(): void {
  abortChat();
  messages.value.push({ id: `e_${msgSeq++}`, role: 'assistant', text: '本轮对话已停止。', error: true });
  void scrollFeedToBottom();
}

function clearConversation(): void {
  abortChat();
  messages.value = [];
  heroCompact.value = false;
}

function toggleConfigPopover(): void {
  if (!configOpen.value) {
    zhidaSecretDraft.value = session.accessSecret.value;
    zhidaConfigError.value = '';
    configMode.value = effectiveBackend.value;
  }
  configOpen.value = !configOpen.value;
}

function openModelConfig(): void {
  zhidaSecretDraft.value = session.accessSecret.value;
  zhidaConfigError.value = '';
  configMode.value = effectiveBackend.value;
  configOpen.value = true;
}

function openZhidaConfig(): void {
  zhidaSecretDraft.value = session.accessSecret.value;
  zhidaConfigError.value = '';
  configMode.value = 'zhida';
}

function onLlmSaved(): void {
  preferredBackend.value = 'llm';
  configOpen.value = false;
}

function saveZhidaSecret(): void {
  const clean = zhidaSecretDraft.value.trim();
  if (!clean) {
    zhidaConfigError.value = '请填写知乎开放平台 Access Secret。';
    return;
  }
  zhidaConfigError.value = '';
  session.accessSecret.value = clean;
  preferredBackend.value = 'zhida';
  configOpen.value = false;
  wb.pushToast('已配置知乎开放平台 Access Secret，刘看山将通过知乎直答回复', 'success');
}

function useHostedZhidaMode(): void {
  if (!hostedZhidaReady.value) return;
  zhidaConfigError.value = '';
  preferredBackend.value = 'zhida';
  configOpen.value = false;
  wb.pushToast(
    `已切换至免登录知乎直答体验（今日剩余 ${session.hostedZhihuQuota.value.zhidaRemaining}/${session.hostedZhihuQuota.value.zhidaLimit} 次）`,
    'success',
  );
}

function clearZhidaSecret(): void {
  zhidaSecretDraft.value = '';
  zhidaConfigError.value = '';
  session.accessSecret.value = '';
  if (preferredBackend.value === 'zhida' && llmReady.value) {
    preferredBackend.value = 'llm';
  }
  wb.pushToast('已清除当前会话的知乎 Access Secret', 'info');
}

function buildZhidaContextPrefix(): string {
  const snap = props.getExploreSnapshot();
  const parts: string[] = [];
  if (snap.wordLabel || snap.ipaLabel) {
    parts.push(`当前探索词条：${snap.wordLabel} ${snap.ipaLabel}${snap.mode !== 'single' && snap.compareLabelB ? ` vs ${snap.compareLabelB}` : ''}`);
  }
  if (snap.activeZhihuTitle) {
    parts.push(`当前阅读知乎：《${snap.activeZhihuTitle}》`);
  }
  if (snap.activeZhihuExcerpt) {
    parts.push(`摘录：${snap.activeZhihuExcerpt.slice(0, 360)}`);
  }
  return parts.length ? `【参考背景】\n${parts.join('\n')}\n\n【问题】\n` : '';
}

async function askZhida(history: KanshanUiMessage[], question: string, signal: AbortSignal) {
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (let i = 1; i < history.length; i++) {
    const previous = history[i - 1];
    const answer = history[i];
    if (previous.role === 'user' && answer.role === 'assistant' && !answer.error) {
      turns.push({ role: 'user', content: previous.text }, { role: 'assistant', content: answer.text });
    }
  }
  const enriched = attachZhidaContext.value ? buildZhidaContextPrefix() + question : question;
  const response = await fetch(publicAssetUrl('/api/zhihu/zhida'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...session.getZhihuHeaders() },
    body: JSON.stringify({ messages: [...turns, { role: 'user', content: enriched }] }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(95000)]),
  });
  const data = (await response.json().catch(() => ({}))) as {
    reply?: string;
    hint?: string;
    code?: string;
    limit?: number;
    _hostedQuota?: unknown;
  };
  session.applyHostedZhihuQuotaFromPayload(data);
  if (!response.ok || typeof data.reply !== 'string') {
    throw new KanshanApiError(data.hint || '知乎直答未返回回答。', data.code);
  }
  return { reply: data.reply, sources: ['知乎直答'], continuation: undefined };
}

async function sendQuestion(overrideText?: string): Promise<void> {
  const q = (overrideText ?? askInput.value).trim();
  if (!q || chatBusy.value) return;

  if (!configured.value) {
    const presetReply = OFFLINE_DEMO_ANSWERS[q];
    if (presetReply) {
      configOpen.value = false;
      if (messages.value.length === 0) heroCompact.value = true;
      messages.value.push({ id: `u_${msgSeq++}`, role: 'user', text: q });
      if (!overrideText) askInput.value = '';
      messages.value.push({
        id: `a_${msgSeq++}`,
        role: 'assistant',
        text: presetReply,
        sources: ['本地语音知识示例'],
      });
      session.exploreKanshanMood.value = 'greet';
      void scrollFeedToBottom();
      return;
    }
    openModelConfig();
    if (!overrideText) askInput.value = q;
    wb.pushToast(
      hostedLlmExhausted.value
        ? `今日免登录免费 AI 对话额度（${hostedAiStatus.value.limit} 次/日）已用完，请填写个人 API Key 继续对话`
        : '请先在此配置模型 API Key 或知乎 Access Secret，即可与刘看山对话',
      'info',
      3000,
    );
    return;
  }

  const useZhida = isZhidaActive.value;
  const useHostedDefaultLlm = usingHostedLlm.value;
  configOpen.value = false;
  if (messages.value.length === 0) {
    heroCompact.value = true;
  }
  const priorHistory = [...messages.value];
  messages.value.push({
    id: `u_${msgSeq++}`,
    role: 'user',
    text: q,
  });
  if (!overrideText) askInput.value = '';
  const ctrl = new AbortController();
  activeAbort = ctrl;
  chatBusy.value = true;
  toolSteps.value = [];
  chatStage.value = useZhida
    ? '刘看山正在通过知乎直答回答…'
    : useHostedDefaultLlm
      ? `刘看山正在通过 ${hostedAiStatus.value.providerName} 回答…`
      : '刘看山正在回答…';
  session.exploreKanshanMood.value = 'computer';
  void scrollFeedToBottom();

  try {
    const { reply, sources, continuation } = useZhida
      ? await askZhida(priorHistory, q, ctrl.signal)
      : await runKanshanChatTurn({
          history: priorHistory,
          userText: q,
          apiKey: useHostedDefaultLlm ? '' : wb.aiToolsApiKey.value.trim(),
          baseUrl: useHostedDefaultLlm ? '' : wb.aiToolsBaseUrl.value.trim(),
          model: useHostedDefaultLlm ? hostedAiStatus.value.model : wb.aiToolsModel.value.trim(),
          useHostedDefault: useHostedDefaultLlm,
          getSnapshot: props.getExploreSnapshot,
          getZhihuHeaders: () => session.getZhihuHeaders(),
          getPreferences: props.getPreferences,
          onStatus: (stage) => {
            if (!ctrl.signal.aborted) chatStage.value = stage;
          },
          onToolStep: (step) => {
            if (!ctrl.signal.aborted && !toolSteps.value.includes(step)) {
              toolSteps.value = [...toolSteps.value, step];
            }
          },
          signal: ctrl.signal,
        });
    if (ctrl.signal.aborted) return;
    messages.value.push({
      id: `a_${msgSeq++}`,
      role: 'assistant',
      text: reply,
      sources,
      continuation,
    });
    session.exploreKanshanMood.value = 'greet';
  } catch (err) {
    if (ctrl.signal.aborted) return;
    const errMsg = err instanceof Error ? err.message : '刘看山请求失败，请检查连接。';
    if (err instanceof KanshanApiError) {
      if (err.code === HOSTED_AI_LIMIT_EXCEEDED) {
        configMode.value = 'llm';
        configOpen.value = true;
        wb.pushToast(errMsg, 'warning', 4200);
      } else if (err.code === session.HOSTED_ZHIHU_ZHIDA_LIMIT) {
        configMode.value = 'zhida';
        configOpen.value = true;
        wb.pushToast(errMsg, 'warning', 4200);
      }
    }
    messages.value.push({
      id: `e_${msgSeq++}`,
      role: 'assistant',
      text: errMsg,
      error: true,
    });
    session.exploreKanshanMood.value = 'sleepy';
  } finally {
    if (activeAbort === ctrl) {
      activeAbort = null;
      chatBusy.value = false;
      chatStage.value = '';
      toolSteps.value = [];
    }
    await scrollFeedToBottom();
  }
}

function copyMessage(text: string): void {
  void navigator.clipboard?.writeText(text).then(
    () => wb.pushToast('已复制回答内容', 'info', 1600),
    () => wb.pushToast('复制失败，请手动选中复制', 'warning', 1800),
  );
}

function retryFromMessage(index: number): void {
  if (chatBusy.value) return;
  const list = messages.value;
  // Find the preceding user prompt for this assistant/error message
  let userIdx = -1;
  for (let i = index - 1; i >= 0; i--) {
    if (list[i].role === 'user') {
      userIdx = i;
      break;
    }
  }
  if (userIdx === -1) return;
  const prompt = list[userIdx].text;
  messages.value = list.slice(0, userIdx);
  void sendQuestion(prompt);
}

function onFeedClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const ipaBtn = target.closest<HTMLButtonElement>('button.chat-ipa-chip[data-ipa]');
  if (ipaBtn?.dataset.ipa) {
    emit('auditionIpa', ipaBtn.dataset.ipa, ipaBtn.textContent || `[${ipaBtn.dataset.ipa}]`);
    return;
  }
  const openBtn = target.closest<HTMLButtonElement>('button.chat-open-zhihu[data-zhihu-url]');
  if (openBtn?.dataset.zhihuUrl) {
    emit('openZhihuUrl', openBtn.dataset.zhihuUrl);
  }
}

function onInputKeydown(ev: KeyboardEvent): void {
  if (ev.isComposing || ev.keyCode === 229) return;
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    void sendQuestion();
  }
}

function ask(prompt: string): void {
  if (!prompt.trim()) return;
  void sendQuestion(prompt);
}

watch(configured, (ok) => {
  if (ok && configOpen.value) {
    configOpen.value = false;
  }
});

onMounted(() => {
  void refreshHostedAiStatus();
});

onBeforeUnmount(() => {
  activeAbort?.abort();
  if (bounceTimer !== null) {
    window.clearTimeout(bounceTimer);
    bounceTimer = null;
  }
});

watch(session.accessSecret, (next) => {
  zhidaSecretDraft.value = next;
  if (isZhidaActive.value && chatBusy.value) abortChat();
});

defineExpose({ openModelConfig, ask });
</script>

<template>
  <section class="kanshan-dock">
    <div class="kanshan-chat-bar">
      <div class="kanshan-bar-heading">
        <strong>刘看山</strong>
        <span v-if="isZhidaActive" class="kanshan-mode-tag">知乎直答</span>
        <span v-else-if="usingHostedLlm" class="kanshan-mode-tag">{{ hostedAiStatus.providerName }}</span>
      </div>
      <div class="chat-bar-right">
        <button
          v-if="messages.length > 0"
          type="button"
          class="btn sm"
          :disabled="chatBusy"
          @click="clearConversation"
        >
          清空对话
        </button>
        <button
          type="button"
          class="btn sm"
          :class="{ active: configOpen }"
          @click="toggleConfigPopover"
        >
          <i :class="configured ? 'dot-ok' : 'dot-warn'" style="margin-right: 4px" />
          <span>{{ statusButtonLabel }}</span>
        </button>
      </div>
    </div>

    <div v-if="configOpen" class="kanshan-config-pop">
      <ModelConnection
        :external-mode="configMode === 'zhida'"
        @choose-preset="configMode = 'llm'"
        @saved="onLlmSaved"
      >
        <template #before-custom>
          <button
            type="button"
            :class="{ active: configMode === 'zhida' }"
            @click="openZhidaConfig"
          >
            知乎直答
          </button>
        </template>
        <template #external-panel>
          <form class="zhida-config-form" @submit.prevent="saveZhidaSecret">
            <div v-if="hostedZhidaReady && !hasSecret" class="zhida-hosted-box" role="status">
              <p class="zhida-config-note">
                官网托管已开启免登录知乎直答体验，今日剩余
                <strong>{{ session.hostedZhihuQuota.value.zhidaRemaining }} / {{ session.hostedZhihuQuota.value.zhidaLimit }}</strong> 次。
              </p>
              <button class="btn sm primary" type="button" @click="useHostedZhidaMode">使用免登录知乎直答</button>
            </div>
            <p v-else-if="hostedZhidaExhausted && !hasSecret" class="zhida-config-error" role="status">
              今日免登录知乎直答额度（{{ session.hostedZhihuQuota.value.zhidaLimit }} 次/日）已用完，请填写下方个人 Access Secret 或切回 DeepSeek 继续对话。
            </p>
            <label>
              <span>知乎开放平台 Access Secret</span>
              <input
                v-model="zhidaSecretDraft"
                class="inp mono"
                type="password"
                autocomplete="off"
                spellcheck="false"
                placeholder="填写知乎开放平台个人 Access Secret（超出免费额度或自用）"
              />
            </label>
            <p class="muted zhida-config-note">
              填写个人 Access Secret 后，刘看山将使用您本人的「知乎直答」额度回答（凭据同步用于左侧知乎检索与正文授权，仅留存当前会话内存）。
            </p>
            <p v-if="zhidaConfigError" class="zhida-config-error" role="alert">{{ zhidaConfigError }}</p>
            <div class="zhida-config-actions">
              <button class="btn primary sm" type="submit">保存并启用</button>
              <button v-if="hasSecret" class="btn sm" type="button" @click="clearZhidaSecret">清除凭据</button>
            </div>
          </form>
        </template>
      </ModelConnection>
    </div>

    <!-- Scrollable Inline Conversation Feed -->
    <div ref="feedRef" class="kanshan-chat-feed selectable" @click="onFeedClick">
      <!-- Liu Kanshan Hero Bar (collapsible into compact strip once chatting) -->
      <div class="kanshan-hero-bar" :class="{ 'is-compact': heroCompact }">
        <div class="kanshan-stage" :class="{ 'is-compact': heroCompact }">
          <div class="kanshan-halo" aria-hidden="true" />
          <button
            type="button"
            class="kanshan-avatar-trigger"
            :class="{ bouncing }"
            title="点击切换刘看山动态神态"
            @click="onClickAvatar"
          >
            <img
              v-if="!imgFallback"
              :src="assetInfo.url"
              alt="刘看山智能伴读"
              @error="imgFallback = true"
            />
            <IconSvg v-else name="compass" :size="heroCompact ? 24 : 36" />
          </button>
          <div v-if="!heroCompact" class="kanshan-ground" />
        </div>

        <div class="kanshan-meta-col">
          <div class="kanshan-head-row">
            <strong class="kanshan-name">刘看山伴读</strong>
            <span class="kanshan-status-pill">{{ assetInfo.tag }}</span>
            <span class="readonly-pill" title="可检索知乎 CLI 与本地知识库/源码，只读不改工程文件">只读检索</span>
            <button
              type="button"
              class="btn xs icon-only hero-toggle"
              :title="heroCompact ? '展开立绘与快捷操作' : '收起立绘栏，增大对话区'"
              :aria-label="heroCompact ? '展开立绘与快捷操作' : '收起立绘栏'"
              @click="heroCompact = !heroCompact"
            >
              <IconSvg :name="heroCompact ? 'chevron-down' : 'chevron-up'" :size="10" />
            </button>
          </div>

          <p v-if="!heroCompact" class="kanshan-tip">{{ session.exploreKanshanText.value }}</p>

          <div v-if="!heroCompact" class="kanshan-actions">
            <button
              v-if="!phonationDemo && !recordings"
              type="button"
              class="btn sm"
              @click="emit('quickAction', 'demo')"
            >
              过渡演示
            </button>
            <button type="button" class="btn sm" @click="emit('quickAction', 'compare')">
              {{ recordings ? '重叠对照' : '双音对照' }}
            </button>
            <button type="button" class="btn sm" @click="emit('quickAction', 'auditionAb')">
              {{ recordings ? '交替试听' : '顺序试听' }}
            </button>
            <button type="button" class="btn sm" @click="emit('quickAction', 'reset')">复位</button>
          </div>
        </div>
      </div>

      <!-- Zhida Context Attachment Bar -->
      <div v-if="isZhidaActive" class="zhida-ctx-bar">
        <label class="zhida-ctx-toggle">
          <input v-model="attachZhidaContext" type="checkbox" />
          <span>提问时附带当前探索主题与阅读摘录</span>
        </label>
      </div>

      <template v-if="messages.length === 0">
        <div class="kanshan-empty-guide">
          <p class="muted">
            {{
              isZhidaActive
                ? usingHostedZhida
                  ? `刘看山当前使用官网免登录知乎直答体验（今日剩余 ${session.hostedZhihuQuota.value.zhidaRemaining}/${session.hostedZhihuQuota.value.zhidaLimit} 次），回复中的 [IPA] 和知乎链接可直接联动左中两栏。`
                  : '刘看山当前使用个人知乎直答额度回答，回复中的 [IPA] 和知乎链接可直接联动左中两栏。'
                : usingHostedLlm
                  ? `刘看山默认已连接 ${hostedAiStatus.providerName} 免登录免费体验（今日剩余 ${hostedAiStatus.remaining}/${hostedAiStatus.limit} 次），可直接查询知乎讨论与当前声道构型；超出后可点右上角填写个人 API Key 或切至知乎直答。`
                  : '可以问当前发音，也可以查询知乎讨论和项目资料；回答中的 [IPA] 与知乎链接可直接联动。'
            }}
          </p>
          <div class="starter-list">
            <button
              v-for="sp in isZhidaActive ? zhidaStarterPrompts : starterPrompts"
              :key="sp"
              type="button"
              class="btn sm starter-choice"
              @click="sendQuestion(sp)"
            >
              {{ sp }}
            </button>
          </div>
        </div>
      </template>

      <template v-else>
        <div
          v-for="(msg, idx) in messages"
          :key="msg.id"
          class="chat-msg"
          :class="[msg.role === 'user' ? 'is-user' : 'is-kanshan', { 'is-error': msg.error }]"
        >
          <div v-if="msg.role === 'assistant'" class="msg-author-row">
            <span class="msg-author-badge">刘看山</span>
            <span v-for="src in msg.sources ?? []" :key="src" class="msg-source-chip">
              {{ src }}
            </span>
            <div class="msg-actions">
              <button
                v-if="!msg.error"
                type="button"
                class="btn xs icon-only"
                title="复制 Markdown"
                aria-label="复制回答"
                @click="copyMessage(msg.text)"
              >
                <IconSvg name="copy" :size="10" />
              </button>
              <button
                v-if="idx === messages.length - 1 || msg.error"
                type="button"
                class="btn xs icon-only"
                :disabled="chatBusy"
                title="重新生成"
                aria-label="重新生成"
                @click="retryFromMessage(idx)"
              >
                <IconSvg name="refresh" :size="10" />
              </button>
            </div>
          </div>
          <div
            v-if="msg.role === 'assistant'"
            class="msg-markdown"
            v-html="renderAssistantHtml(msg.text)"
          />
          <div v-else class="msg-user-text">{{ msg.text }}</div>
        </div>
      </template>

      <div v-if="chatBusy" class="chat-busy-block" role="status">
        <div class="chat-busy-row">
          <span class="busy-dot" />
          <span class="muted">{{ chatStage || '刘看山正在思考…' }}</span>
          <button type="button" class="btn sm" style="margin-left: auto" @click="stopChat">停止</button>
        </div>
        <div v-if="toolSteps.length" class="tool-step-list">
          <span v-for="step in toolSteps" :key="step" class="msg-source-chip">{{ step }}</span>
        </div>
      </div>
    </div>

    <!-- Direct Inline Composer -->
    <div class="kanshan-composer">
      <textarea
        v-model="askInput"
        aria-label="向刘看山提问"
        rows="2"
        class="inp kanshan-textarea"
        :placeholder="
          isZhidaActive
            ? '向刘看山提问（当前使用知乎直答；回车发送，Shift+回车换行）…'
            : llmConfigured
              ? '向刘看山提问（回车发送，Shift+回车换行；可查知乎与本地知识库）…'
              : usingHostedLlm
                ? `向刘看山提问（默认 ${hostedAiStatus.providerName} 免登录体验，今日剩余 ${hostedAiStatus.remaining}/${hostedAiStatus.limit} 次；回车发送）…`
                : '先点击上方「配置 API」（支持 DeepSeek / OpenAI / 知乎直答），即可在此与刘看山直接对话…'
        "
        @keydown="onInputKeydown"
      />
      <button
        type="button"
        class="btn sm primary"
        :disabled="chatBusy || !askInput.trim()"
        @click="sendQuestion()"
      >
        发送
      </button>
    </div>
  </section>
</template>

<style scoped>
.kanshan-dock {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  overflow: hidden;
}

.kanshan-hero-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 9px;
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--selected) 44%, var(--panel));
  border: var(--border-w) solid var(--panel-border);
  flex: none;
}

.kanshan-hero-bar.is-compact {
  padding: 4px 8px;
  gap: 8px;
}

.kanshan-stage {
  position: relative;
  width: 82px;
  height: 82px;
  padding: 8px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: var(--r-panel);
  background: radial-gradient(
    circle at 50% 48%,
    color-mix(in srgb, var(--panel) 84%, var(--accent) 16%) 0%,
    color-mix(in srgb, var(--app) 58%, transparent) 100%
  );
  border: 1px solid color-mix(in srgb, var(--panel-border) 72%, transparent);
}

.kanshan-stage.is-compact {
  width: 34px;
  height: 34px;
  padding: 2px;
  border-radius: var(--r-ctrl);
}

.kanshan-halo {
  position: absolute;
  inset: 6px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--panel) 60%, var(--accent) 22%) 0%,
    transparent 74%
  );
  pointer-events: none;
}

.kanshan-ground {
  position: absolute;
  bottom: 6px;
  left: 50%;
  transform: translateX(-50%);
  width: 48px;
  height: 7px;
  border-radius: 50%;
  background: radial-gradient(
    ellipse at center,
    color-mix(in srgb, var(--shadow-ink) 24%, var(--accent) 26%) 0%,
    transparent 72%
  );
  pointer-events: none;
}

.kanshan-avatar-trigger {
  position: relative;
  width: 100%;
  height: 100%;
  flex: none;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  transition: transform var(--dur-fast) var(--ease-out-expo);
  display: grid;
  place-items: center;
}

.kanshan-avatar-trigger:hover {
  transform: translateY(-2px) scale(1.05);
}

.kanshan-avatar-trigger.bouncing {
  animation: kanshanBounce 0.48s var(--ease-out-expo);
}

@keyframes kanshanBounce {
  0% {
    transform: scale(1, 1) translateY(0);
  }
  28% {
    transform: scale(1.08, 0.9) translateY(2px);
  }
  62% {
    transform: scale(0.96, 1.06) translateY(-6px) rotate(2deg);
  }
  100% {
    transform: scale(1, 1) translateY(0);
  }
}

.kanshan-avatar-trigger img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  filter: drop-shadow(0 4px 10px color-mix(in srgb, var(--shadow-ink) 18%, transparent));
}

.kanshan-meta-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.kanshan-head-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.hero-toggle {
  margin-left: auto;
}

.kanshan-name {
  font-size: 0.958333rem;
  color: var(--accent);
}

.kanshan-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--app) 72%, transparent);
  border: 1px solid var(--panel-border);
  color: var(--teal);
}

.kanshan-status-pill::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.readonly-pill {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 80%, transparent);
}

.kanshan-tip {
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.44;
  color: var(--text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.kanshan-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.zhida-ctx-bar {
  flex: none;
  padding: 4px 8px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--selected) 36%, var(--panel));
  border: 1px solid var(--panel-border);
}

.zhida-ctx-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8125rem;
  color: var(--muted);
  cursor: pointer;
}

.kanshan-chat-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  flex: none;
}

.kanshan-bar-heading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.916667rem;
  color: var(--text);
}

.kanshan-mode-tag {
  font-size: 0.75rem;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
  color: var(--accent);
}

.zhida-config-form {
  display: grid;
  gap: 10px;
  width: 100%;
  color: var(--text);
}

.zhida-config-form label {
  display: grid;
  gap: 5px;
  font-weight: 600;
  font-size: 0.916667rem;
}

.zhida-config-form input {
  width: 100%;
  min-width: 0;
  height: 32px;
  font-weight: 400;
}

.zhida-config-note {
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.5;
}

.zhida-config-error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}

.zhida-config-actions {
  display: flex;
  gap: 8px;
}

.chat-bar-right {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.kanshan-config-pop {
  padding: 8px 9px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 68%, var(--panel));
  max-height: min(250px, 42%);
  overflow-y: auto;
  flex: none;
}

.kanshan-chat-feed {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 8px 9px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 54%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-family: var(--font-ui);
  font-variant-numeric: lining-nums tabular-nums;
}

.kanshan-empty-guide {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 0.833333rem;
  line-height: 1.48;
}

.kanshan-empty-guide p {
  margin: 0;
}

.starter-list {
  display: grid;
  gap: 5px;
}

.starter-choice {
  height: auto;
  min-height: var(--control-height-sm);
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  padding: 5px 8px;
  line-height: 1.35;
}

.chat-msg {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.875rem;
  line-height: 1.54;
}

.chat-msg.is-user {
  align-self: flex-end;
  max-width: 88%;
  padding: 6px 9px;
  border-radius: var(--r-panel) var(--r-panel) 2px var(--r-panel);
  background: var(--accent);
  color: var(--on-accent);
}

.chat-msg.is-kanshan {
  align-self: stretch;
  padding: 7px 9px;
  border-radius: var(--r-panel) var(--r-panel) var(--r-panel) 3px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  color: var(--text);
}

.chat-msg.is-error {
  border-color: color-mix(in srgb, var(--danger) 55%, var(--panel-border));
}

.msg-author-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.msg-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.msg-author-badge {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--accent);
}

.msg-source-chip {
  font-size: 0.72rem;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--selected) 68%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--panel-border));
  color: var(--muted);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.msg-markdown {
  overflow-wrap: anywhere;
}

.msg-markdown :deep(p) {
  margin: 0 0 6px;
}
.msg-markdown :deep(p:last-child) {
  margin-bottom: 0;
}
.msg-markdown :deep(ul),
.msg-markdown :deep(ol) {
  margin: 3px 0 6px;
  padding-left: 18px;
}
.msg-markdown :deep(code) {
  padding: 1px 4px;
  border-radius: var(--r-ctrl);
  background: var(--selected);
  font-family: var(--font-mono);
  font-size: 0.82rem;
}
.msg-markdown :deep(pre) {
  margin: 4px 0;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 80%, transparent);
  overflow-x: auto;
}
.msg-markdown :deep(a) {
  color: var(--accent);
  text-decoration: underline;
}
.msg-markdown :deep(.md-table-wrap) {
  overflow-x: auto;
}
.msg-markdown :deep(table) {
  border-collapse: collapse;
  font-size: 0.85em;
}
.msg-markdown :deep(th),
.msg-markdown :deep(td) {
  padding: 3px 6px;
  border: 1px solid var(--panel-border);
}
.msg-markdown :deep(h1),
.msg-markdown :deep(h2),
.msg-markdown :deep(h3) {
  font-size: 1.06em;
  margin: 5px 0;
}
.msg-markdown :deep(blockquote) {
  margin: 4px 0;
  padding-left: 8px;
  border-left: 2px solid var(--accent);
}

.msg-markdown :deep(.chat-ipa-chip) {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  margin: 0 1px;
  border-radius: var(--r-ctrl);
  color: var(--accent);
  font: inherit;
  font-family: var(--font-ipa);
  background: color-mix(in srgb, var(--selected) 72%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  cursor: pointer;
}

.msg-markdown :deep(.chat-ipa-chip:hover) {
  background: var(--accent);
  color: var(--on-accent);
}

.msg-markdown :deep(.chat-open-zhihu) {
  display: inline-flex;
  align-items: center;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--teal) 38%, var(--panel-border));
  background: color-mix(in srgb, var(--teal) 12%, var(--panel));
  color: var(--teal);
  font-size: 0.75rem;
  cursor: pointer;
}

.msg-markdown :deep(.chat-open-zhihu:hover) {
  background: var(--teal);
  color: var(--on-accent);
}

.msg-user-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.chat-busy-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 5px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--panel) 84%, transparent);
}

.chat-busy-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8125rem;
}

.tool-step-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.busy-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulseDot 1s ease-in-out infinite;
}

@keyframes pulseDot {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.88);
  }
  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}

.kanshan-composer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: end;
  flex: none;
}

.zhida-hosted-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  background: color-mix(in srgb, var(--selected) 52%, var(--panel));
}

.kanshan-textarea {
  resize: none;
  min-height: 44px;
  max-height: 92px;
  padding: 5px 8px;
  line-height: 1.42;
  font-size: 0.875rem;
}
</style>
